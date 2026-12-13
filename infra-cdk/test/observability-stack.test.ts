// infra-cdk/test/observability-stack.test.ts
import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { ObservabilityStack } from '../lib/observability-stack';

describe('ObservabilityStack', () => {
  let template: Template;
  beforeAll(() => {
    const app = new cdk.App();
    const stack = new ObservabilityStack(app, 'TestObs', {
      env: { account: '111111111111', region: 'ap-northeast-2' },
      projectName: 'ontology-mfg', envName: 'dev',
      clusterName: 'ontology-mfg-dev-cluster',
      apiServiceName: 'ontology-mfg-dev-api',
      webServiceName: 'ontology-mfg-dev-web',
    });
    template = Template.fromStack(stack);
  });

  test('Dashboard "MFG Demo Health"', () => {
    template.resourceCountIs('AWS::CloudWatch::Dashboard', 1);
  });

  test('6 CW alarms', () => {
    template.resourceCountIs('AWS::CloudWatch::Alarm', 6);
  });

  // RunningTaskCount exists only in ECS/ContainerInsights. In AWS/ECS the alarm had no
  // data and never fired; missing data must count as breaching (no task = no datapoint).
  test('task-count alarms read Container Insights and breach on missing data', () => {
    for (const service of ['ontology-mfg-dev-web', 'ontology-mfg-dev-api']) {
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        Namespace: 'ECS/ContainerInsights',
        MetricName: 'RunningTaskCount',
        Dimensions: Match.arrayWith([{ Name: 'ServiceName', Value: service }]),
        ComparisonOperator: 'LessThanThreshold',
        Threshold: 2,
        TreatMissingData: 'breaching',
      });
    }
    const alarms = Object.values(template.findResources('AWS::CloudWatch::Alarm')) as any[];
    expect(alarms.filter((a) => a.Properties.MetricName === 'RunningTaskCount'
      && a.Properties.Namespace === 'AWS/ECS')).toHaveLength(0);
  });

  // The guardrail-blocks alarm needs a metric source: the API log line, via a filter.
  test('guardrail blocks are counted from the API log group', () => {
    template.hasResourceProperties('AWS::Logs::MetricFilter', {
      LogGroupName: '/aws/ecs/ontology-mfg-dev-api',
      FilterPattern: '"guardrail intervened"',
      MetricTransformations: [Match.objectLike({
        MetricNamespace: 'MfgDemo',
        MetricName: 'mfg.guardrails.blocks.count',
        MetricValue: '1',
        DefaultValue: 0,
      })],
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'MfgDemo', MetricName: 'mfg.guardrails.blocks.count',
    });
  });
});
