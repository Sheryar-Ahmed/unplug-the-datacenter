terraform {
  required_version = "~> 1.17"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
  # The bucket comes from infra/account. The hourly cleanup reads it, too.
  backend "s3" {}
}

provider "aws" {
  region = "us-east-1"
  default_tags {
    tags = {
      Project = "unplug-the-datacenter"
      Run     = local.name
    }
  }
}

variable "setup" {
  description = "1: one of everything, 2: two app copies, 3: standby database, 4: Aurora"
  type        = number
  validation {
    condition     = contains([1, 2, 3, 4], var.setup)
    error_message = "The setup must be 1, 2, 3 or 4."
  }
}

variable "run" {
  description = "A short name for this run, so that several can exist at once"
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9]{1,12}$", var.run))
    error_message = "Use 1 to 12 small letters and digits."
  }
}

variable "image" {
  description = "The container image of the shop"
  type        = string
}

variable "zones" {
  description = "Two data centers, by the ID that means the same place in every AWS account"
  type        = list(string)
  default     = ["use1-az1", "use1-az2"]
  validation {
    condition     = length(distinct(var.zones)) == 2 && length(var.zones) == 2
    error_message = "Exactly two different zones are needed."
  }
}

locals {
  name = "utd-${var.setup}-${var.run}"

  # The whole difference between the four setups.
  setup = {
    1 = { app_copies = 1, standby = false, aurora = false }
    2 = { app_copies = 2, standby = false, aurora = false }
    3 = { app_copies = 2, standby = true, aurora = false }
    4 = { app_copies = 2, standby = false, aurora = true }
  }[var.setup]
}

output "shop" {
  value = "http://${aws_lb.shop.dns_name}"
}

output "database" {
  description = "The name AWS uses for the database, to break and restore it"
  value       = local.setup.aurora ? aws_rds_cluster.aurora[0].cluster_identifier : aws_db_instance.postgres[0].identifier
}

output "dark_zone_tests" {
  description = "For each zone, the prepared test that cuts its network"
  value       = { for zone, test in aws_fis_experiment_template.dark_zone : zone => test.id }
}
