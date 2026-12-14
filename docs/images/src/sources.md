# Sources of the architecture figure

Where each value in `docs/images/architecture-detail-*` comes from. Checked on
2026-12-14. "Account" means a read-only `describe` / `list` call on the deployed
environment; nothing in the figure names an account, an ARN or a resource.

## Layout

| Claim | Value | Source |
|---|---|---|
| Stacks | 6 CDK stacks; only the edge stack is in us-east-1 | `infra-cdk/bin/app.ts` |
| CloudFront | custom domain with an ACM certificate, caching disabled, compression off, a verify header added to origin requests | `infra-cdk/lib/edge-stack.ts`, `infra-cdk/lib/origin-verify.ts`, ADR-007 |
| Lambda@Edge | viewer-request, Node.js 22; no sign-in cookie → 302 to the API's login | `infra-cdk/lib/edge-stack.ts`, `infra-cdk/lib/lambda-edge/index.js.tmpl` |
| Cognito | hosted UI, authorization code grant, 6 groups, self sign-up off; the API verifies the ID token | `infra-cdk/lib/edge-stack.ts`, `api/middleware_auth.py` |
| ALB | internet-facing, 2 Availability Zones, listener HTTP 80, security group admits the CloudFront origin-facing prefix list, forwards only with the verify header (default 403), `/api/*` to api and the rest to web | `infra-cdk/lib/compute-stack.ts`, `infra-cdk/lib/network-stack.ts`, account |
| VPC | shared with the sister project, 2 Availability Zones, public and private subnets, 2 NAT gateways | `infra-cdk/lib/network-stack.ts`, account |
| VPC endpoints | interface endpoints for Bedrock runtime, ECR, CloudWatch Logs, Secrets Manager and STS (among others), a gateway endpoint for S3 | account |
| api service | 2 tasks, 1 vCPU, 2 GB, ARM64, port 8000 | `infra-cdk/lib/compute-stack.ts` |
| web service | 2 tasks, 0.5 vCPU, 1 GB, ARM64, port 3000, Next.js 16 | `infra-cdk/lib/compute-stack.ts`, `web/package.json` |
| loader task | 1 vCPU, 2 GB, ARM64; runs only the steps it is given; the graph step empties the graph first | account (task definition), `loader/run.sh` |
| Read-only Cypher | deny-list before the query is sent, 100 rows / 32 KB; the API role holds read actions only | `api/services/cypher_guard.py`, `infra-cdk/lib/compute-stack.ts`, ADR-002 |
| Aurora PostgreSQL | Serverless v2, 0.5 to 2 ACU, one jsonb table `mfg_docs`, port 5432 | `infra-cdk/lib/data-stack.ts`, `api/services/store.py`, account |
| Neptune | Serverless, 1 to 8 NCU, engine 1.4.8.1, IAM authentication, port 8182 | `infra-cdk/lib/data-stack.ts`, account |
| Ontology size | 22 classes, 27 relationship types | `ontology/registry.py` |
| Bedrock | chat on `claude-sonnet-5-5` (global inference profile) with `converse_stream` and a tool loop; Guardrails on the question and the answer; Haiku 5.5 for the 8D draft and follow-ups; Titan Embed v2, 1024 dimensions | `api/config.py`, `api/services/agent.py`, `infra-cdk/lib/ai-stack.ts`, ADR-009, ADR-011 |
| OpenSearch Serverless | VECTORSEARCH collection; BM25 and k-NN fused by RRF; one document per node of the 15 entry classes | `infra-cdk/lib/data-stack.ts`, `api/services/search.py`, `data/load_search.py` |
| CloudWatch | log retention 1 month, 6 alarms, 1 dashboard | `infra-cdk/lib/compute-stack.ts`, `infra-cdk/lib/observability-stack.ts` |
| ECR, SSM | immutable image tags; the tag each service runs is an SSM parameter | `infra-cdk/lib/compute-stack.ts`, `scripts/deploy.sh` |
| Security groups | Neptune 8182 and Aurora 5432 admit the api security group only | `infra-cdk/lib/network-stack.ts` |

## Paths

| Claim | Value | Source |
|---|---|---|
| api → Bedrock | through the `bedrock-runtime` interface endpoint (private DNS on) | account |
| api → OpenSearch Serverless | inside the VPC the collection name resolves to the OpenSearch Serverless VPC endpoint (private hosted zone with a wildcard record); the collection's network policy also allows public access. Packets were not traced | account; the loader run of 2026-12-14 reached the collection from the private subnets |
| api → Cognito | token exchange and JWKS go to us-east-1 through a NAT gateway (no endpoint for Cognito in the VPC) | `api/routers/auth.py`, `api/middleware_auth.py`, account |
| Failure paths | synthetic fallback per scenario; Bedrock calls bounded to 25 s; the document store falls back to memory and says so; ECS deployment circuit breaker with rollback | `api/routers/*.py`, ADR-003, ADR-014, `infra-cdk/lib/compute-stack.ts` |

## Measured values

| Claim | Value | Source |
|---|---|---|
| First visible text of a chat turn | 2.1 s with progress notes, 17.1 s before | ADR-013, measured in the VPC on 2026-10-26 (one-off task, real Neptune) |
| Answer after tool results | starts about 8 s after the call | ADR-013, same measurement |
| Graph size | 10,844 nodes, 31,119 edges | loader run of 2026-10-25, `python -m data.load_graph --dry-run` |
| Search index | 4,370 documents, 15 entry classes | loader log of 2026-12-14 |
| Index reload | 72 s | loader log of 2026-12-14: step start 14:52:50 UTC, done 14:54:02 UTC |

No load test was run; the figure has no throughput or concurrency number.

## Prices (Seoul Region, AWS Price List API, effective 2026-12-01)

| Claim | Value | Source |
|---|---|---|
| NAT gateway | 0.059 USD per GB processed, 0.059 USD per hour | Price List API, `AmazonEC2`, usage types `APN2-NatGateway-Bytes` / `-Hours` |
| Interface endpoint | 0.01 USD per GB (first 1 PB a month), 0.013 USD per endpoint-hour | Price List API, `AmazonVPC`, usage types `APN2-VpcEndpoint-Bytes` / `-Hours` |
| ALB responses to CloudFront | no charge for data an AWS origin (such as a load balancer) sends to CloudFront. Requests CloudFront sends to the origin (POST, PUT) are billed as data transfer out to origin; the figure gives no rate for them | [Amazon CloudFront pay-as-you-go pricing](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/) |

The charge of the OpenSearch Serverless VPC endpoint was not checked, so the
figure gives none.
