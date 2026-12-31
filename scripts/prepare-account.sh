#!/usr/bin/env bash
# Runs once in AWS CloudShell. Prepares an empty AWS account for the tests:
# a budget, a private bucket, an image store and the roles for GitHub.
# It shows what it wants to make and asks before it makes anything.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=1.17.3
case "$(uname -m)" in
  x86_64) ARCH=amd64 SUM=c020da3e2b9e6ab1484119034bfe4233aa2b1669fc10e2455edded020ccd0510 ;;
  aarch64) ARCH=arm64 SUM=f776c79bfd8ab9c2ddef36a2a2c27b8b44f9cd0ab56f7e6ce1e39e5884a985db ;;
  *) echo "unknown processor" >&2; exit 1 ;;
esac

# CloudShell's home folder is too small for this, so it goes to the temporary one.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSLo "$work/terraform.zip" "https://releases.hashicorp.com/terraform/$VERSION/terraform_${VERSION}_linux_$ARCH.zip"
echo "$SUM  $work/terraform.zip" | sha256sum --check --quiet
unzip -q "$work/terraform.zip" terraform -d "$work"
export TF_DATA_DIR="$work/data"

servers=$(aws ec2 describe-instances --region us-east-1 --query 'length(Reservations)' --output text)
databases=$(aws rds describe-db-instances --region us-east-1 --query 'length(DBInstances)' --output text)
if [ "$servers" != 0 ] || [ "$databases" != 0 ]; then
  echo "This account already has servers or databases. Please use an empty one." >&2
  exit 1
fi

read -rp "Email address for the cost warnings: " TF_VAR_email
export TF_VAR_email
"$work/terraform" -chdir=infra/account init -input=false -lockfile=readonly
"$work/terraform" -chdir=infra/account apply

echo
echo "Done. GitHub needs these two values as secrets:"
echo "  AWS_ACCOUNT_ID    $("$work/terraform" -chdir=infra/account output -raw account)"
echo "  AWS_STATE_BUCKET  $("$work/terraform" -chdir=infra/account output -raw state_bucket)"
