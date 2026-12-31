# Runs once, by hand, in an AWS account that has nothing else in it.
# It prepares the account so that GitHub can run the tests without any AWS key.
terraform {
  required_version = "~> 1.17"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
}

provider "aws" {
  region = "us-east-1"
  default_tags {
    tags = { Project = "unplug-the-datacenter" }
  }
}

variable "email" {
  description = "Gets a warning when the tests cost more than planned"
  type        = string
  sensitive   = true
}

variable "repository" {
  description = "This GitHub repository, with the numbers that never change. See: gh api repos/OWNER/REPO/actions/oidc/customization/sub"
  type        = string
  default     = "Sheryar-Ahmed@98022295/unplug-the-datacenter@1515121826"
  validation {
    condition     = can(regex("^[^*?:/]+@[0-9]+/[^*?:/]+@[0-9]+$", var.repository))
    error_message = "Must look like owner@123/repository@456, without wildcards."
  }
}

data "aws_caller_identity" "me" {}

locals {
  account = data.aws_caller_identity.me.account_id
}

# AWS updates this only every 8 to 12 hours. It is a warning, not a brake.
resource "aws_budgets_budget" "tests" {
  name         = "unplug-the-datacenter"
  budget_type  = "COST"
  limit_amount = "60"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "notification" {
    for_each = [15, 30, 45]
    content {
      comparison_operator        = "GREATER_THAN"
      notification_type          = "ACTUAL"
      threshold                  = notification.value
      threshold_type             = "ABSOLUTE_VALUE"
      subscriber_email_addresses = [var.email]
    }
  }
}

# Terraform writes down here what exists, so that the cleanup can delete it.
resource "aws_s3_bucket" "state" {
  bucket_prefix = "unplug-the-datacenter-"
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_ecr_repository" "shop" {
  name                 = "utd-shop"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true
}

# Every run brings its own image. AWS throws them away after a day.
resource "aws_ecr_lifecycle_policy" "shop" {
  repository = aws_ecr_repository.shop.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Delete after one day"
      selection    = { tagStatus = "any", countType = "sinceImagePushed", countUnit = "days", countNumber = 1 }
      action       = { type = "expire" }
    }]
  })
}

output "state_bucket" {
  value = aws_s3_bucket.state.id
}

output "account" {
  value = local.account
}
