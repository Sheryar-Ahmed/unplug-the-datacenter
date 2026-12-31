# With a pretend AWS. It needs no account.
mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{}" }
  }
}

variables {
  email = "somebody@example.com"
}

run "only_this_repository_gets_in" {
  command = plan

  assert {
    condition = alltrue([
      for room, policy in data.aws_iam_policy_document.github_may_enter : anytrue([
        for c in policy.statement[0].condition :
        c.test == "StringEquals" && c.variable == "token.actions.githubusercontent.com:sub" &&
        tolist(c.values) == tolist(["repo:Sheryar-Ahmed@98022295/unplug-the-datacenter@1515121826:environment:${room}"])
      ])
    ])
    error_message = "Only jobs of this repository in the right environment may use a role."
  }
  assert {
    condition     = length(aws_budgets_budget.tests.notification) == 3 && aws_budgets_budget.tests.limit_amount == "60"
    error_message = "The budget must warn three times on the way to $60."
  }
  assert {
    condition     = aws_s3_bucket_public_access_block.state.block_public_policy && aws_s3_bucket_public_access_block.state.restrict_public_buckets
    error_message = "The state must stay private."
  }
}

run "the_cleanup_cannot_make_anything" {
  command = plan

  assert {
    condition = length([
      for action in flatten(data.aws_iam_policy_document.cleanup.statement[*].actions) : action
      if can(regex(":(\\*|Create|Run|Start|Restore|Register|Modify|Pass|Attach|Authorize)", action))
    ]) == 0
    error_message = "The cleanup runs without anybody's approval, so it may only look and delete."
  }
}

run "no_wildcards" {
  command = plan
  variables { repository = "Sheryar-Ahmed@98022295/*" }
  expect_failures = [var.repository]
}
