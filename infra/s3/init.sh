#!/bin/bash
# Creates local buckets and their settings. Safe to run many times.
set -euo pipefail
S3=(aws --endpoint-url http://s3:9000)

for bucket in adspherio-public adspherio-private; do
  "${S3[@]}" s3api head-bucket --bucket "$bucket" 2>/dev/null || "${S3[@]}" s3api create-bucket --bucket "$bucket" >/dev/null
  "${S3[@]}" s3api put-bucket-lifecycle-configuration --bucket "$bucket" \
    --lifecycle-configuration file:///config/lifecycle-tmp.json
  "${S3[@]}" s3api put-bucket-cors --bucket "$bucket" --cors-configuration file:///config/cors.json
done

# Only the public bucket can be read without credentials.
"${S3[@]}" s3api put-bucket-policy --bucket adspherio-public --policy file:///config/public-read-policy.json

# Email logo (emails load it from PUBLIC_ASSETS_URL). Staging/production: pnpm --filter @adspherio/api brand:upload
"${S3[@]}" s3 cp /brand/adspherio-logo-email@2x.png s3://adspherio-public/brand/adspherio-logo-email@2x.png \
  --content-type image/png --cache-control "public, max-age=31536000" --only-show-errors

echo "s3 buckets ready"
