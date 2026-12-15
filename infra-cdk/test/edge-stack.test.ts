// infra-cdk/test/edge-stack.test.ts
import * as fs from 'fs';
import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { EdgeStack } from '../lib/edge-stack';

describe('EdgeStack', () => {
  let template: Template;
  beforeAll(() => {
    const app = new cdk.App();
    const stack = new EdgeStack(app, 'TestEdge', {
      env: { account: '111111111111', region: 'us-east-1' },  // EdgeStack runs in us-east-1
      projectName: 'ontology-mfg',
      envName: 'dev',
      albDnsName: 'mfg-dev-alb-1234.elb.amazonaws.com',
      domainName: 'mfg-ontology.whchoi.net',
      hostedZoneName: 'whchoi.net',
    });
    template = Template.fromStack(stack);
  });

  test('Cognito user pool with self-signup off', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
    });
  });

  test('two seed users (admin + demo)', () => {
    template.resourceCountIs('AWS::Cognito::UserPoolUser', 2);
  });

  // The repo's copy of the seed passwords was scrubbed to a placeholder; a custom resource
  // calling adminSetUserPassword would reset both demo logins to it on the next deploy.
  // Credentials live in 1Password, never in the template.
  test('no custom resource sets Cognito passwords', () => {
    const calls = JSON.stringify(template.findResources('Custom::AWS'));
    expect(calls).not.toMatch(/adminSetUserPassword/i);
  });

  test('6 user-pool groups', () => {
    template.resourceCountIs('AWS::Cognito::UserPoolGroup', 6);
  });

  test('CloudFront distribution', () => {
    template.resourceCountIs('AWS::CloudFront::Distribution', 1);
  });

  // The ALB 403s any request without X-Origin-Verify (ComputeStack), so losing this
  // header on a redeploy is a full outage. Logical ID locked: the live distribution.
  test('ALB origin sends X-Origin-Verify from Secrets Manager (by name, never a literal)', () => {
    const dists = template.findResources('AWS::CloudFront::Distribution');
    expect(Object.keys(dists)).toEqual(['Distribution830FAC52']);
    const origins = (Object.values(dists)[0] as any).Properties.DistributionConfig.Origins;
    expect(origins).toHaveLength(1);
    expect(origins[0].OriginCustomHeaders).toEqual([{
      HeaderName: 'X-Origin-Verify',
      HeaderValue: '{{resolve:secretsmanager:ontology-mfg/dev/cloudfront-origin-verify:SecretString:::}}',
    }]);
  });

  test('Lambda@Edge function (viewer-request)', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'index.handler',
    });
  });

  test('Lambda@Edge runs on a supported Node.js runtime (nodejs20.x is deprecated)', () => {
    // Match the auth function by its inline code — CDK's own helper Lambdas share the handler name.
    const authFns = Object.values(template.findResources('AWS::Lambda::Function')).filter(
      (fn: any) => JSON.stringify(fn.Properties?.Code ?? {}).includes('mfg_id_token'),
    );
    expect(authFns).toHaveLength(1);
    expect((authFns[0] as any).Properties.Runtime).toBe('nodejs22.x');
  });

  describe('viewer-request handler', () => {
    // The template is plain JS with build-time placeholders; run it as-is.
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'lambda-edge', 'index.js.tmpl'), 'utf-8');
    const mod: { exports: any } = { exports: {} };
    new Function('module', 'exports', src)(mod, mod.exports);
    const handler: (e: unknown) => Promise<any> = mod.exports.handler;

    const viewerRequest = (uri: string, cookie?: string) => ({
      Records: [{ cf: { request: { uri, headers: cookie ? { cookie: [{ key: 'Cookie', value: cookie }] } : {} } } }],
    });

    test('unauthenticated viewers go to /api/auth/login, which issues the OAuth state', async () => {
      const res = await handler(viewerRequest('/chat'));
      expect(res.status).toBe('302');
      expect(res.headers.location[0].value).toBe('/api/auth/login');
    });

    test.each(['/api/auth/login', '/api/auth/callback?code=x&state=y', '/api/auth/logout', '/api/auth/whoami'])(
      '%s bypasses the cookie check (the API handles it)',
      async (uri) => {
        const res = await handler(viewerRequest(uri));
        expect(res.uri).toBe(uri);
      },
    );

    test('viewers with the id-token cookie pass through', async () => {
      const res = await handler(viewerRequest('/chat', 'foo=1; mfg_id_token=abc'));
      expect(res.uri).toBe('/chat');
    });
  });

  // ADR-007 invariant: SSE paths must NOT enable origin compression,
  // otherwise CloudFront buffers chunks and phase chips arrive in a
  // single burst. The CloudFront distribution must therefore have at
  // least one cache behavior with Compress: false on an /api/* SSE path
  // (the deciding behavior is whichever one routes /api/chat or /api/eight-d).
  // We assert the negative here: at least one cache behavior in the
  // distribution has Compress=false. If the team ever flips compression
  // on globally, this test fails fast.
  test('At least one CloudFront cache behavior has Compress:false (ADR-007)', () => {
    const dists = template.findResources('AWS::CloudFront::Distribution');
    let foundUncompressedBehavior = false;
    for (const dist of Object.values(dists)) {
      const cfg = (dist as any).Properties?.DistributionConfig ?? {};
      const all = [
        cfg.DefaultCacheBehavior,
        ...(cfg.CacheBehaviors ?? []),
      ].filter(Boolean);
      for (const cb of all) {
        if (cb.Compress === false) {
          foundUncompressedBehavior = true;
          break;
        }
      }
    }
    if (!foundUncompressedBehavior) {
      throw new Error(
        'No CloudFront cache behavior has Compress:false — ' +
        'SSE paths require origin compression disabled (ADR-007). ' +
        'Add a separate cache behavior for /api/chat,/api/eight-d,/api/insights ' +
        'with compress=false in EdgeStack.',
      );
    }
  });
  // GET /api/ops/resources reads this distribution and this user pool. ComputeStack owns
  // the API task role but cannot name them, so the grant is made here, on the role by name.
  describe('infra status reads for the API task role', () => {
    const apiPolicies = (): any[] =>
      (Object.values(template.findResources('AWS::IAM::Policy')) as any[]).filter((p) =>
        JSON.stringify(p.Properties.Roles ?? []).includes('ontology-mfg-dev-ecs-task-role-api'));

    test('the distribution id is published where the API looks for it', () => {
      template.hasResourceProperties('AWS::SSM::Parameter', {
        Name: '/ontology-mfg-dev/edge/distribution-id',
        Type: 'String',
        Value: { Ref: 'Distribution830FAC52' },
      });
    });

    test('one policy on the role: three reads, each on one resource of this stack', () => {
      const policies = apiPolicies();
      expect(policies).toHaveLength(1);
      expect(policies[0].Properties.Roles).toEqual(['ontology-mfg-dev-ecs-task-role-api']);
      expect(policies[0].Properties.PolicyDocument.Statement).toEqual([
        {
          Effect: 'Allow',
          Action: 'cloudfront:GetDistribution',
          Resource: { 'Fn::Join': ['', [
            'arn:', { Ref: 'AWS::Partition' }, ':cloudfront::111111111111:distribution/',
            { Ref: 'Distribution830FAC52' },
          ]] },
        },
        {
          Effect: 'Allow',
          Action: 'cognito-idp:DescribeUserPool',
          Resource: { 'Fn::GetAtt': ['UserPool6BA7E5F2', 'Arn'] },
        },
        {
          Effect: 'Allow',
          Action: 'ssm:GetParameter',
          Resource: { 'Fn::Join': ['', [
            'arn:', { Ref: 'AWS::Partition' }, ':ssm:us-east-1:111111111111:parameter',
            { Ref: 'DistributionIdParam86E45413' },
          ]] },
        },
      ]);
    });

    // ListDistributions returns every distribution of the account with its origin
    // headers (other projects' X-Origin-Verify values); ListUsers returns e-mail addresses.
    test('never a list of distributions, a read of users or a wildcard', () => {
      const statements = apiPolicies().flatMap((p) => p.Properties.PolicyDocument.Statement);
      const actions = statements.flatMap((s) => ([] as string[]).concat(s.Action));
      expect(actions.filter((a) => /List|Admin|\*/.test(a))).toEqual([]);
      for (const s of statements) {
        expect(([] as any[]).concat(s.Resource)).not.toContain('*');
      }
    });
  });

  // The API sends the browser to Cognito with logout_uri=https://<domain>/ (trailing
  // slash, exact match). That URL was only on the live client by hand — keep it in code.
  test('app client registers both logout URLs', () => {
    template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      LogoutURLs: [
        'https://mfg-ontology.whchoi.net/',
        'https://mfg-ontology.whchoi.net/api/auth/logout',
      ],
      CallbackURLs: ['https://mfg-ontology.whchoi.net/api/auth/callback'],
    });
  });
});
