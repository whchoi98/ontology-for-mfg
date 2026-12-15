import * as cdk from 'aws-cdk-lib';
import { Stack, StackProps, RemovalPolicy, CfnOutput, Tags } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { ORIGIN_VERIFY_HEADER, originVerifySecretName, originVerifyValue } from './origin-verify';

export interface ComputeStackProps extends StackProps {
  projectName: string;
  envName: string;
  vpc: ec2.IVpc;
  albSg: ec2.SecurityGroup;
  webSg: ec2.SecurityGroup;
  apiSg: ec2.SecurityGroup;
  /** Secrets Manager name of the X-Origin-Verify value (default `<project>/<env>/cloudfront-origin-verify`). */
  originVerifySecretName?: string;
}

export class ComputeStack extends Stack {
  public readonly cluster: ecs.Cluster;
  public readonly alb: elbv2.ApplicationLoadBalancer;
  public readonly webRepo: ecr.Repository;
  public readonly apiRepo: ecr.Repository;
  public readonly apiTaskRole: iam.Role;
  public readonly webTaskRole: iam.Role;

  constructor(scope: Construct, id: string, props: ComputeStackProps) {
    super(scope, id, props);
    const { projectName, envName, vpc, albSg, webSg, apiSg } = props;
    const prefix = `${projectName}-${envName}`;

    // ==== ECR (×2) ====
    // Immutable tags: an image is pushed once as :<git sha> (scripts/deploy.sh) and never
    // overwritten, so a task definition revision always names the exact build it runs.
    const repoProps = {
      imageScanOnPush: true,
      imageTagMutability: ecr.TagMutability.IMMUTABLE,
      lifecycleRules: [
        { rulePriority: 1, description: 'untagged layers from rebuilds',
          tagStatus: ecr.TagStatus.UNTAGGED, maxImageAge: cdk.Duration.days(14) },
        { rulePriority: 2, description: 'keep the newest 30 builds (rollback window)',
          tagStatus: ecr.TagStatus.ANY, maxImageCount: 30 },
      ],
      removalPolicy: RemovalPolicy.DESTROY,
      emptyOnDelete: true,
    };
    this.webRepo = new ecr.Repository(this, 'WebRepo', { repositoryName: `${prefix}-web`, ...repoProps });
    this.apiRepo = new ecr.Repository(this, 'ApiRepo', { repositoryName: `${prefix}-api`, ...repoProps });

    // The tag each service runs lives in SSM (/<prefix>/image-tag/{api,web}), written by
    // scripts/deploy.sh. CloudFormation resolves it on every deploy, so a compute deploy
    // for an unrelated infra change keeps the running build instead of reverting it.
    const imageTag = (service: 'api' | 'web') =>
      ssm.StringParameter.valueForStringParameter(this, `/${prefix}/image-tag/${service}`);

    // ==== ECS Cluster ====
    this.cluster = new ecs.Cluster(this, 'Cluster', {
      clusterName: `${prefix}-cluster`,
      vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    // ==== Task Roles ====
    this.webTaskRole = new iam.Role(this, 'WebTaskRole', {
      roleName: `${prefix}-ecs-task-role-web`,
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
    });
    this.apiTaskRole = new iam.Role(this, 'ApiTaskRole', {
      roleName: `${prefix}-ecs-task-role-api`,
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
    });
    this.apiTaskRole.addToPolicy(new iam.PolicyStatement({
      actions: [
        'bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream',
        'bedrock:Retrieve', 'bedrock:RetrieveAndGenerate',
        'bedrock:ApplyGuardrail',
      ],
      resources: ['*'],
    }));
    // Read-only openCypher (ADR-002): the API never writes the graph — the loader task
    // has its own role — so a deny-list bypass in chat._tool_neptune still cannot mutate it.
    this.apiTaskRole.addToPolicy(new iam.PolicyStatement({
      actions: ['neptune-db:ReadDataViaQuery', 'neptune-db:GetQueryStatus'],
      resources: [`arn:aws:neptune-db:${this.region}:${this.account}:*/*`],
    }));
    this.apiTaskRole.addToPolicy(new iam.PolicyStatement({
      actions: ['aoss:APIAccessAll'],
      resources: [`arn:aws:aoss:${this.region}:${this.account}:collection/*`],
    }));
    this.apiTaskRole.addToPolicy(new iam.PolicyStatement({
      actions: ['secretsmanager:GetSecretValue'],
      resources: [`arn:aws:secretsmanager:${this.region}:${this.account}:secret:${prefix}-*`],
    }));

    // ---- Infra status page (GET /api/ops/resources, api/services/infra_status.py) ----
    // Describe-only reads of this deployment's own resources. The CloudFront and Cognito
    // reads are granted in EdgeStack, next to the resources they name.
    // Service ARNs are spelled out, not taken from the services: a reference would make
    // the role's policy depend on the service that depends on the role.
    this.apiTaskRole.addToPolicy(new iam.PolicyStatement({
      sid: 'InfraStatusEcsServices',
      actions: ['ecs:DescribeServices'],
      resources: ['api', 'web'].map((service) =>
        `arn:aws:ecs:${this.region}:${this.account}:service/${prefix}-cluster/${prefix}-${service}`),
    }));
    // Neptune's management API is the RDS one, so one statement covers both clusters.
    // Their identifiers start with the prefix (the Aurora one is CloudFormation-generated
    // from the stack name).
    this.apiTaskRole.addToPolicy(new iam.PolicyStatement({
      sid: 'InfraStatusDbClusters',
      actions: ['rds:DescribeDBClusters'],
      resources: [`arn:aws:rds:${this.region}:${this.account}:cluster:${prefix}-*`],
    }));
    // BatchGetCollection has no resource type; the collection name is a condition key.
    this.apiTaskRole.addToPolicy(new iam.PolicyStatement({
      sid: 'InfraStatusSearchCollection',
      actions: ['aoss:BatchGetCollection'],
      resources: ['*'],
      conditions: { StringEquals: { 'aoss:collection': `${prefix}-search` } },
    }));
    // GetMetricData has no resource-level permission: this is a read of any metric in the
    // account. The page asks for ServerlessDatabaseCapacity of the two clusters only.
    this.apiTaskRole.addToPolicy(new iam.PolicyStatement({
      sid: 'InfraStatusCapacityMetric',
      actions: ['cloudwatch:GetMetricData'],
      resources: ['*'],
    }));

    // ==== Loader task role (created by hand before CDK) — Titan v2 for search embeddings ====
    // Imported by name; CDK attaches a separate policy and leaves the role's own
    // LoaderPolicy (Neptune / AOSS / logs) untouched.
    const loaderRole = iam.Role.fromRoleName(this, 'LoaderTaskRole', `${prefix}-loader-task-role`);
    new iam.Policy(this, 'LoaderEmbeddingPolicy', {
      roles: [loaderRole],
      statements: [new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [`arn:aws:bedrock:${this.region}::foundation-model/amazon.titan-embed-text-v2:0`],
      })],
    });

    // ==== Web Task Definition (ARM64, 0.5 vCPU / 1 GB) ====
    const webLogs = new logs.LogGroup(this, 'WebLogs', {
      logGroupName: `/aws/ecs/${prefix}-web`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const webTask = new ecs.FargateTaskDefinition(this, 'WebTask', {
      family: `${prefix}-web`,
      cpu: 512,
      memoryLimitMiB: 1024,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.ARM64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
      taskRole: this.webTaskRole,
    });
    webTask.addContainer('web', {
      containerName: 'web',
      image: ecs.ContainerImage.fromEcrRepository(this.webRepo, imageTag('web')),
      portMappings: [{ containerPort: 3000 }],
      logging: ecs.LogDrivers.awsLogs({ logGroup: webLogs, streamPrefix: 'web' }),
      environment: {
        NEXT_PUBLIC_API_BASE: '/api',
      },
    });

    // ==== API Task Definition (ARM64, 1 vCPU / 2 GB) ====
    const apiLogs = new logs.LogGroup(this, 'ApiLogs', {
      logGroupName: `/aws/ecs/${prefix}-api`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const apiTask = new ecs.FargateTaskDefinition(this, 'ApiTask', {
      family: `${prefix}-api`,
      cpu: 1024,
      memoryLimitMiB: 2048,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.ARM64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
      taskRole: this.apiTaskRole,
    });
    apiTask.addContainer('api', {
      containerName: 'api',
      image: ecs.ContainerImage.fromEcrRepository(this.apiRepo, imageTag('api')),
      portMappings: [{ containerPort: 8000 }],
      logging: ecs.LogDrivers.awsLogs({ logGroup: apiLogs, streamPrefix: 'api' }),
      environment: {
        AWS_REGION: this.region,
        NEPTUNE_ENDPOINT: cdk.Fn.sub('https://${Endpoint}:8182', {
          Endpoint: cdk.Fn.importValue(`${prefix}-neptune-endpoint`),
        }),
        // os-endpoint export is "https://<host>" — strip prefix to get bare host
        OPENSEARCH_HOST: cdk.Fn.select(2, cdk.Fn.split('/', cdk.Fn.importValue(`${prefix}-os-endpoint`))),
        BEDROCK_GUARDRAIL_ID: cdk.Fn.importValue(`${prefix}-guardrail-id`),
        AURORA_SECRET_ARN: cdk.Fn.importValue(`${prefix}-aurora-secret-arn`),
        // The infra status page derives the ECS, Neptune and collection names from it.
        MFG_RESOURCE_PREFIX: prefix,
      },
    });

    // ==== Services ====
    // Plan 2 Tasks 26-28: Web image built + pushed; desiredCount 0 → 2.
    // Releases roll out through CloudFormation (new task definition revision): start the
    // new tasks before stopping old ones (minHealthyPercent 100), and see rollbackOnFailure.
    const webService = new ecs.FargateService(this, 'WebService', {
      serviceName: `${prefix}-web`,
      cluster: this.cluster,
      taskDefinition: webTask,
      desiredCount: 2,
      minHealthyPercent: 100,
      securityGroups: [webSg],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      assignPublicIp: false,
    });
    const apiService = new ecs.FargateService(this, 'ApiService', {
      serviceName: `${prefix}-api`,
      cluster: this.cluster,
      taskDefinition: apiTask,
      desiredCount: 2,
      minHealthyPercent: 100,
      securityGroups: [apiSg],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      assignPublicIp: false,
    });

    // A build that fails its health checks rolls back instead of holding the stack update.
    // Set on the L1: the L2 `circuitBreaker` prop also adds DeploymentController {Type: ECS},
    // which CloudFormation treats as a replacement of these fixed-name services.
    for (const service of [webService, apiService]) {
      (service.node.defaultChild as ecs.CfnService).addPropertyOverride(
        'DeploymentConfiguration.DeploymentCircuitBreaker', { Enable: true, Rollback: true });
    }

    // ==== ALB + Listener + Target Groups ====
    this.alb = new elbv2.ApplicationLoadBalancer(this, 'Alb', {
      loadBalancerName: `${prefix}-alb`,
      vpc,
      internetFacing: true,
      securityGroup: albSg,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
    });
    // Only CloudFront may reach the services. The SG admits only the CloudFront
    // origin-facing prefix list, but that list covers every distribution in every
    // account — so each forward rule also requires the X-Origin-Verify header that
    // EdgeStack's origin sends, and anything else gets the default 403.
    // Web is priority 100 (not 50000: the out-of-band copy of this rule holds that
    // priority on the live listener, and a clash fails the deploy with PriorityInUse).
    const originVerified = elbv2.ListenerCondition.httpHeader(ORIGIN_VERIFY_HEADER, [
      originVerifyValue(originVerifySecretName(this, projectName, envName, props.originVerifySecretName)),
    ]);
    const listener = this.alb.addListener('HttpListener', {
      port: 80,
      open: false,
      defaultAction: elbv2.ListenerAction.fixedResponse(403, { contentType: 'text/plain', messageBody: 'Forbidden' }),
    });

    listener.addTargets('WebTarget', {
      targetGroupName: `${prefix}-tg-web`,
      port: 3000,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [webService],
      healthCheck: { path: '/api/health-web', healthyHttpCodes: '200' },
      priority: 100,
      conditions: [originVerified],
    });
    listener.addTargets('ApiTarget', {
      targetGroupName: `${prefix}-tg-api`,
      port: 8000,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [apiService],
      healthCheck: { path: '/healthz', healthyHttpCodes: '200' },
      priority: 10,
      conditions: [elbv2.ListenerCondition.pathPatterns(['/api/*']), originVerified],
    });

    Tags.of(this).add('Project', projectName);
    Tags.of(this).add('Env', envName);

    new CfnOutput(this, 'AlbDnsName',  { value: this.alb.loadBalancerDnsName, exportName: `${prefix}-alb-dns` });
    new CfnOutput(this, 'ClusterName', { value: this.cluster.clusterName,     exportName: `${prefix}-cluster-name` });
    new CfnOutput(this, 'WebRepoUri',  { value: this.webRepo.repositoryUri,   exportName: `${prefix}-web-repo-uri` });
    new CfnOutput(this, 'ApiRepoUri',  { value: this.apiRepo.repositoryUri,   exportName: `${prefix}-api-repo-uri` });
  }
}
