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

echo "s3 buckets ready"
