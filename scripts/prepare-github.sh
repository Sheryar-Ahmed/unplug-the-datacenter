#!/usr/bin/env bash
# Runs once, with the GitHub command line tool. Makes the two rooms that the AWS
# roles let in. In "aws" every job waits for an approval. "aws-cleanup" does not
# wait, because it must work at night. Both accept only the main branch.
set -euo pipefail
REPO=${1:?usage: prepare-github.sh OWNER/REPO}
me=$(gh api user --jq .id)

make() { # name, reviewers
  echo "{\"reviewers\": $2, \"deployment_branch_policy\": {\"protected_branches\": false, \"custom_branch_policies\": true}}" |
    gh api -X PUT "repos/$REPO/environments/$1" --input - --silent
  gh api "repos/$REPO/environments/$1/deployment-branch-policies" --jq '.branch_policies[].name' | grep -qx main ||
    gh api -X POST "repos/$REPO/environments/$1/deployment-branch-policies" -f name=main --silent
  echo "made $1"
}
make aws "[{\"type\": \"User\", \"id\": $me}]"
make aws-cleanup "[]"
