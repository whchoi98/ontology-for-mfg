// infra-cdk/test/compute-stack.test.ts
import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { NetworkStack } from '../lib/network-stack';
import { ComputeStack } from '../lib/compute-stack';

describe('ComputeStack', () => {
  let template: Template;

  beforeAll(() => {
    const app = new cdk.App();
    const env = { account: '111111111111', region: 'ap-northeast-2' };
    const network = new NetworkStack(app, 'TestNetwork', {
      env, projectName: 'ontology-mfg', envName: 'dev',
      retailVpcExportName: 'ontology-retail-dev-vpc-id',
      privateSubnetIds: ['subnet-0a00000000000001a', 'subnet-0a00000000000002a', 'subnet-0a00000000000003a'],
      publicSubnetIds:  ['subnet-0b00000000000001b',  'subnet-0b00000000000002b',  'subnet-0b00000000000003b'],
    });
    const compute = new ComputeStack(app, 'TestCompute', {
      env, projectName: 'ontology-mfg', envName: 'dev',
      vpc: network.vpc, albSg: network.albSg, webSg: network.webSg, apiSg: network.apiSg,
    });
    template = Template.fromStack(compute);
  });

  test('2 ECR repos', () => {
    template.resourceCountIs('AWS::ECR::Repository', 2);
  });

  // Release tags are immutable git SHAs (scripts/deploy.sh); `latest` can no longer be
  // moved under a running service.
  test('ECR tags are immutable and old builds expire', () => {
    const repos = Object.values(template.findResources('AWS::ECR::Repository')) as any[];
    for (const repo of repos) {
      expect(repo.Properties.ImageTagMutability).toBe('IMMUTABLE');
      const rules = JSON.parse(repo.Properties.LifecyclePolicy.LifecyclePolicyText).rules;
      expect(rules.map((r: any) => r.selection.tagStatus)).toEqual(['untagged', 'any']);
    }
  });

  test('task definitions take their image tag from SSM, never :latest', () => {
    const params = template.toJSON().Parameters ?? {};
    const ssmDefaults = Object.values(params)
      .filter((p: any) => p.Type === 'AWS::SSM::Parameter::Value<String>')
      .map((p: any) => p.Default);
    expect(ssmDefaults).toEqual(expect.arrayContaining([
      '/ontology-mfg-dev/image-tag/api', '/ontology-mfg-dev/image-tag/web',
    ]));
    const taskDefs = Object.values(template.findResources('AWS::ECS::TaskDefinition'));
    expect(taskDefs).toHaveLength(2);
    for (const td of taskDefs) {
      const image = JSON.stringify((td as any).Properties.ContainerDefinitions[0].Image);
      expect(image).not.toContain(':latest');
      expect(image).toMatch(/SsmParameterValue.*imagetag/i);
    }
  });

  test('services roll back a failed deployment', () => {
    const services = Object.values(template.findResources('AWS::ECS::Service')) as any[];
    expect(services).toHaveLength(2);
    for (const svc of services) {
      expect(svc.Properties.DeploymentConfiguration.DeploymentCircuitBreaker)
        .toEqual({ Enable: true, Rollback: true });
      expect(svc.Properties.DeploymentConfiguration.MinimumHealthyPercent).toBe(100);
      // Adding DeploymentController to these fixed-name services means a replacement.
      expect(svc.Properties.DeploymentController).toBeUndefined();
    }
  });

  // The loader task role predates CDK; data/load_search.py now embeds documents with Titan v2.
  test('loader role may invoke only the Titan v2 embedding model', () => {
    const policies = Object.values(template.findResources('AWS::IAM::Policy')) as any[];
    const loader = policies.filter((p) =>
      JSON.stringify(p.Properties.Roles ?? []).includes('ontology-mfg-dev-loader-task-role'));
    expect(loader).toHaveLength(1);
    expect(loader[0].Properties.PolicyDocument.Statement).toEqual([{
      Effect: 'Allow',
      Action: 'bedrock:InvokeModel',
      Resource: 'arn:aws:bedrock:ap-northeast-2::foundation-model/amazon.titan-embed-text-v2:0',
    }]);
  });

  // ADR-002 follow-up: the regex deny-list in chat._tool_neptune is the first line of
  // defence; IAM must also refuse writes so a deny-list bypass cannot mutate the graph.
  test('API task role can only read Neptune (no write/delete/wildcard)', () => {
    const neptuneActions: string[] = [];
    for (const policy of Object.values(template.findResources('AWS::IAM::Policy'))) {
      for (const stmt of (policy as any).Properties.PolicyDocument.Statement) {
        const actions = ([] as string[]).concat(stmt.Action);
        neptuneActions.push(...actions.filter((a) => a.startsWith('neptune-db:')));
      }
    }
    expect(neptuneActions).toContain('neptune-db:ReadDataViaQuery');
    expect(neptuneActions).not.toContain('neptune-db:*');
    expect(neptuneActions).not.toContain('neptune-db:connect'); // legacy catch-all
    expect(neptuneActions.filter((a) => /Write|Delete|Reset|Start/.test(a))).toEqual([]);
  });

  // GET /api/ops/resources (api/services/infra_status.py) describes the resources the demo
  // runs on. Each read is pinned to this deployment; an action or a wildcard added here
  // widens what the API task can learn about the rest of the account.
  describe('infra status reads on the API task role', () => {
    const apiStatements = (): any[] => {
      const policies = Object.values(template.findResources('AWS::IAM::Policy')) as any[];
      const api = policies.filter((p) =>
        JSON.stringify(p.Properties.Roles ?? []).includes('ApiTaskRole12FAD4A7'));
      expect(api).toHaveLength(1);
      return api[0].Properties.PolicyDocument.Statement;
    };
    const statement = (sid: string) => apiStatements().find((s) => s.Sid === sid);

    test('ECS: DescribeServices on the two services, by ARN', () => {
      expect(statement('InfraStatusEcsServices')).toEqual({
        Sid: 'InfraStatusEcsServices',
        Effect: 'Allow',
        Action: 'ecs:DescribeServices',
        Resource: [
          'arn:aws:ecs:ap-northeast-2:111111111111:service/ontology-mfg-dev-cluster/ontology-mfg-dev-api',
          'arn:aws:ecs:ap-northeast-2:111111111111:service/ontology-mfg-dev-cluster/ontology-mfg-dev-web',
        ],
      });
    });

    test('clusters: DescribeDBClusters on identifiers that start with the prefix', () => {
      expect(statement('InfraStatusDbClusters')).toEqual({
        Sid: 'InfraStatusDbClusters',
        Effect: 'Allow',
        Action: 'rds:DescribeDBClusters',
        Resource: 'arn:aws:rds:ap-northeast-2:111111111111:cluster:ontology-mfg-dev-*',
      });
    });

    // BatchGetCollection takes no resource; without the condition it would describe any
    // collection of the account by name.
    test('collection: BatchGetCollection only for the collection named <prefix>-search', () => {
      expect(statement('InfraStatusSearchCollection')).toEqual({
        Sid: 'InfraStatusSearchCollection',
        Effect: 'Allow',
        Action: 'aoss:BatchGetCollection',
        Resource: '*',
        Condition: { StringEquals: { 'aoss:collection': 'ontology-mfg-dev-search' } },
      });
    });

    test('metrics: GetMetricData alone, no other CloudWatch action', () => {
      expect(statement('InfraStatusCapacityMetric')).toEqual({
        Sid: 'InfraStatusCapacityMetric',
        Effect: 'Allow',
        Action: 'cloudwatch:GetMetricData',
        Resource: '*',
      });
    });

    // The account-wide grants of the role, all of them: Bedrock (models are chosen by
    // configuration) and the metric read. A new unconditioned "*" has to be added here.
    test('the only unconditioned Resource:* grants are Bedrock and the metric read', () => {
      const open = apiStatements()
        .filter((s) => ([] as string[]).concat(s.Resource).includes('*') && !s.Condition)
        .flatMap((s) => ([] as string[]).concat(s.Action));
      expect(open.sort()).toEqual([
        'bedrock:ApplyGuardrail', 'bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream',
        'bedrock:Retrieve', 'bedrock:RetrieveAndGenerate',
        'cloudwatch:GetMetricData',
      ]);
    });

    // CloudFront and Cognito are granted in EdgeStack on the exact distribution and pool.
    test('no list, no write and no edge read comes from this stack', () => {
      const actions = apiStatements().flatMap((s) => ([] as string[]).concat(s.Action));
      const status = actions.filter((a) => /^(ecs|rds|aoss|cloudwatch|cloudfront|cognito-idp|ssm):/.test(a));
      expect(status.sort()).toEqual([
        'aoss:APIAccessAll', 'aoss:BatchGetCollection', 'cloudwatch:GetMetricData',
        'ecs:DescribeServices', 'rds:DescribeDBClusters',
      ]);
    });

    test('the API container is told the resource prefix the names derive from', () => {
      const defs = Object.values(template.findResources('AWS::ECS::TaskDefinition')) as any[];
      const api = defs.find((d) => d.Properties.Family === 'ontology-mfg-dev-api');
      expect(api.Properties.ContainerDefinitions[0].Environment).toEqual(
        expect.arrayContaining([{ Name: 'MFG_RESOURCE_PREFIX', Value: 'ontology-mfg-dev' }]),
      );
    });
  });

  test('ALB listener with /api/* rule', () => {
    template.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
      Conditions: Match.arrayWith([
        Match.objectLike({
          Field: 'path-pattern',
          PathPatternConfig: { Values: Match.arrayWith(['/api/*']) },
        }),
      ]),
    });
  });

  // CloudFront → ALB origin verification (live since 2026-11-11, out-of-band first).
  // A redeploy that loses any of this reopens the ALB to every CloudFront distribution.
  describe('X-Origin-Verify gate on the :80 listener', () => {
    const ORIGIN_REF = '{{resolve:secretsmanager:ontology-mfg/dev/cloudfront-origin-verify:SecretString:::}}';
    const headerCondition = {
      Field: 'http-header',
      HttpHeaderConfig: { HttpHeaderName: 'X-Origin-Verify', Values: [ORIGIN_REF] },
    };
    const rules = () => Object.values(template.findResources('AWS::ElasticLoadBalancingV2::ListenerRule')) as any[];

    test('default action is a fixed 403, never a forward', () => {
      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
        Port: 80,
        DefaultActions: [{
          Type: 'fixed-response',
          FixedResponseConfig: { StatusCode: '403', ContentType: 'text/plain', MessageBody: 'Forbidden' },
        }],
      });
    });

    test('api rule (priority 10) needs /api/* and the header', () => {
      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
        Priority: 10,
        Conditions: Match.arrayWith([
          Match.objectLike({ Field: 'path-pattern', PathPatternConfig: { Values: ['/api/*'] } }),
          headerCondition,
        ]),
        Actions: [Match.objectLike({ Type: 'forward', TargetGroupArn: { Ref: 'AlbHttpListenerApiTargetGroup47BD0ADD' } })],
      });
    });

    test('web rule (priority 100) needs the header', () => {
      template.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
        Priority: 100,
        Conditions: [headerCondition],
        Actions: [Match.objectLike({ Type: 'forward', TargetGroupArn: { Ref: 'AlbHttpListenerWebTargetGroup69202507' } })],
      });
    });

    test('every forward rule carries the header; 50000 stays free for the out-of-band rule', () => {
      expect(rules()).toHaveLength(2);
      for (const rule of rules()) {
        expect(rule.Properties.Conditions).toContainEqual(headerCondition);
        expect(rule.Properties.Priority).not.toBe(50000);
      }
    });

    // Name, not partial ARN: "...-verify" ends in hyphen + 6 chars, which Secrets Manager
    // reads as the ARN's random suffix (ResourceNotFoundException at deploy time).
    test('header value is a by-name Secrets Manager dynamic reference, never a literal', () => {
      const json = JSON.stringify(template.toJSON());
      expect(json).toContain(ORIGIN_REF);
      expect(json).not.toMatch(/secret:ontology-mfg\/dev\/cloudfront-origin-verify/);
    });

    // Existing ALB / listener / target groups / api rule must update in place.
    test('ALB resources keep their deployed logical IDs', () => {
      const ids = Object.keys(template.toJSON().Resources);
      expect(ids).toEqual(expect.arrayContaining([
        'Alb16C2F182', 'AlbHttpListener00C8B33E',
        'AlbHttpListenerWebTargetGroup69202507', 'AlbHttpListenerApiTargetGroup47BD0ADD',
        'AlbHttpListenerApiTargetRule7DCC7126',
      ]));
    });
  });

  test('2 Fargate services with ARM64', () => {
    template.resourceCountIs('AWS::ECS::Service', 2);
    template.hasResourceProperties('AWS::ECS::TaskDefinition', {
      RuntimePlatform: { CpuArchitecture: 'ARM64' },
    });
  });

  // Locks in the IAM-scoping invariant from the 0.4.0 harness-eval
  // finding: no IAM policy attached to a task role may grant
  // Action:"*" with Resource:"*". A regression here would mean the
  // API/Web tasks could perform any AWS action against any resource.
  test('No IAM policy grants Action:* on Resource:* (allow effect)', () => {
    const policies = template.findResources('AWS::IAM::Policy');
    for (const [logicalId, policy] of Object.entries(policies)) {
      const stmts = (policy as any).Properties?.PolicyDocument?.Statement ?? [];
      for (const stmt of stmts) {
        const actions = Array.isArray(stmt.Action) ? stmt.Action : [stmt.Action];
        const resources = Array.isArray(stmt.Resource) ? stmt.Resource : [stmt.Resource];
        const wildcardAction = actions.includes('*');
        const wildcardResource = resources.includes('*');
        if (wildcardAction && wildcardResource && stmt.Effect !== 'Deny') {
          throw new Error(
            `IAM Policy ${logicalId} grants Action:"*" on Resource:"*" — ` +
            `task roles must be scoped (see harness-eval 0.4.0 finding).`,
          );
        }
      }
    }
  });
});
