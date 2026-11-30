#!/usr/bin/env bash
# Deploys the stack, then uploads dist/ with cache headers. Expects STACK_NAME, REGION, DOMAIN, HOSTED_ZONE_ID.
set -euo pipefail

echo "Deploying stack $STACK_NAME"
sam deploy \
  --template-file infra/template.yml \
  --config-file "$(pwd)/infra/samconfig.toml" \
  --stack-name "$STACK_NAME" \
  --region "$REGION" \
  --parameter-overrides "Domain=$DOMAIN" "HostedZoneId=$HOSTED_ZONE_ID"

output() {
  aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
BUCKET=$(output S3BucketName)
DISTRIBUTION_ID=$(output CloudFrontDistributionId)

echo "Uploading to s3://$BUCKET"
# Hashed and versioned files never change, so browsers can keep them for a year.
aws s3 sync dist/assets "s3://$BUCKET/assets" --delete --cache-control "public, max-age=31536000, immutable"
aws s3 sync dist "s3://$BUCKET" --exclude "*" --include "maplibre-gl-worker-*.mjs" \
  --content-type "text/javascript" --cache-control "public, max-age=31536000, immutable"
# Stop data changes weekly.
aws s3 sync dist/data "s3://$BUCKET/data" --delete --cache-control "public, max-age=86400"
# Everything else (index.html, favicon, sample) is checked on every visit.
aws s3 sync dist "s3://$BUCKET" --delete \
  --exclude "assets/*" --exclude "data/*" --exclude "maplibre-gl-worker-*.mjs" \
  --cache-control "no-cache"

echo "Clearing the CDN cache for pages and data"
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths "/" "/index.html" "/data/*" "/sample-activity.csv" > /dev/null
echo "Done: https://$DOMAIN"
