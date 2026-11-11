import { SecretValue } from 'aws-cdk-lib';
import { Construct } from 'constructs';

/**
 * CloudFront → ALB origin verification. EdgeStack sends this header on every origin
 * request; the ComputeStack listener forwards only requests that carry the matching
 * value and answers everything else with 403. Both stacks must agree on the header
 * name and the secret, so they come from here.
 */
export const ORIGIN_VERIFY_HEADER = 'X-Origin-Verify';

/**
 * Secrets Manager secret holding the header value (plain SecretString, created
 * out-of-band). Override with `--context originVerifySecretName=...` or the stack prop.
 */
export function originVerifySecretName(
  scope: Construct, projectName: string, envName: string, override?: string,
): string {
  return override
    ?? (scope.node.tryGetContext('originVerifySecretName') as string | undefined)
    ?? `${projectName}/${envName}/cloudfront-origin-verify`;
}

/**
 * CloudFormation dynamic reference to the header value, resolved at deploy time in the
 * stack's own account + region; the value never enters the template, an export or SSM.
 * Each stack calls this on its own (EdgeStack is in us-east-1, so the secret needs a
 * us-east-1 replica under the same name).
 *
 * By name, not via `Secret.fromSecretNameV2(...).secretValue`: that renders a partial
 * ARN, and a name ending in a hyphen + 6 characters ("-verify") is then read as the
 * random ARN suffix, so Secrets Manager returns ResourceNotFoundException.
 */
export function originVerifyValue(secretName: string): string {
  return SecretValue.secretsManager(secretName).unsafeUnwrap();
}
