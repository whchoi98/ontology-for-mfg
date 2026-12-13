// infra-cdk/test/app.test.ts
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Every other suite builds one stack on its own. The six stacks are only wired together
// in bin/app.ts (props handed from stack to stack, cross-region references, dependency
// order), so a wiring mistake used to surface at `cdk deploy`. Synthesize the real app.
describe('bin/app.ts', () => {
  const saved = { ...process.env };
  let outdir: string;

  beforeAll(() => {
    outdir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfg-cdk-app-'));
    const cdkJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cdk.json'), 'utf-8'));
    process.env.CDK_DEFAULT_ACCOUNT = '111111111111';
    process.env.CDK_OUTDIR = outdir;
    // What the CLI passes: cdk.json context plus the subnet ids scripts/deploy.sh supplies.
    process.env.CDK_CONTEXT_JSON = JSON.stringify({
      ...cdkJson.context,
      privateSubnetIds: 'subnet-0a00000000000001a,subnet-0a00000000000002a',
      publicSubnetIds: 'subnet-0b00000000000001b,subnet-0b00000000000002b',
    });
    jest.isolateModules(() => {
      require('../bin/app');
    });
  });

  afterAll(() => {
    process.env = saved;
    fs.rmSync(outdir, { recursive: true, force: true });
  });

  test('synthesizes the six stacks, EdgeStack in us-east-1', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(outdir, 'manifest.json'), 'utf-8'));
    const stacks = Object.entries(manifest.artifacts as Record<string, any>)
      .filter(([, a]) => a.type === 'aws:cloudformation:stack');
    expect(stacks.map(([name]) => name).sort()).toEqual([
      'ontology-mfg-dev-ai',
      'ontology-mfg-dev-compute',
      'ontology-mfg-dev-data',
      'ontology-mfg-dev-edge',
      'ontology-mfg-dev-network',
      'ontology-mfg-dev-observability',
    ]);
    const region = (name: string) =>
      (stacks.find(([n]) => n === name)![1].environment as string).split('/').pop();
    expect(region('ontology-mfg-dev-edge')).toBe('us-east-1');
    expect(region('ontology-mfg-dev-compute')).toBe('ap-northeast-2');
  });

  // Both stacks resolve the origin-verify header from the same secret name; if they
  // disagreed, CloudFront would send a value the ALB listener rejects (403 for everyone).
  test('CloudFront and the ALB listener reference the same origin-verify secret', () => {
    const read = (stack: string) =>
      fs.readFileSync(path.join(outdir, `${stack}.template.json`), 'utf-8');
    const ref = /\{\{resolve:secretsmanager:[^}]+\}\}/g;
    const edge = new Set(read('ontology-mfg-dev-edge').match(ref));
    const compute = new Set(read('ontology-mfg-dev-compute').match(ref));
    expect(edge.size).toBe(1);
    expect([...compute]).toEqual([...edge]);
  });
});
