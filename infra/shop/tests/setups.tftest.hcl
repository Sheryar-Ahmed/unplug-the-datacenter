# Checks the plan of every setup with a pretend AWS. It needs no account.
mock_provider "aws" {
  mock_data "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/pretend" }
  }
  mock_data "aws_rds_engine_version" {
    defaults = { version_actual = "17.0" }
  }
}

variables {
  run   = "test"
  image = "example/shop:test"
}

run "one_of_everything" {
  command = plan
  variables { setup = 1 }

  assert {
    condition     = aws_ecs_service.shop.desired_count == 1
    error_message = "Setup 1 has one app copy."
  }
  assert {
    condition     = length(aws_db_instance.postgres) == 1 && !aws_db_instance.postgres[0].multi_az && length(aws_rds_cluster.aurora) == 0
    error_message = "Setup 1 has one Postgres without a standby."
  }
}

run "two_app_copies" {
  command = plan
  variables { setup = 2 }

  assert {
    condition     = aws_ecs_service.shop.desired_count == 2
    error_message = "Setup 2 has two app copies."
  }
  assert {
    condition     = length(aws_db_instance.postgres) == 1 && !aws_db_instance.postgres[0].multi_az && length(aws_rds_cluster.aurora) == 0
    error_message = "Setup 2 has the same database as setup 1."
  }
}

run "standby_database" {
  command = plan
  variables { setup = 3 }

  assert {
    condition     = aws_ecs_service.shop.desired_count == 2 && aws_db_instance.postgres[0].multi_az
    error_message = "Setup 3 adds a standby."
  }
}

run "aurora" {
  command = plan
  variables { setup = 4 }

  assert {
    condition     = aws_ecs_service.shop.desired_count == 2 && length(aws_rds_cluster_instance.aurora) == 2 && length(aws_db_instance.postgres) == 0
    error_message = "Setup 4 has two Aurora databases and no other Postgres."
  }
}

run "same_in_all_setups" {
  command = plan
  variables { setup = 3 }

  assert {
    condition     = aws_db_instance.postgres[0].instance_class == "db.t4g.micro" && aws_db_instance.postgres[0].allocated_storage == 20
    error_message = "The prices in docs/plan.md are for db.t4g.micro with 20 GB."
  }
  assert {
    condition     = aws_db_instance.postgres[0].skip_final_snapshot && aws_db_instance.postgres[0].delete_automated_backups
    error_message = "Nothing may stay behind after a test."
  }
  assert {
    condition     = !aws_db_instance.postgres[0].publicly_accessible && aws_vpc_security_group_ingress_rule.database_from_app.cidr_ipv4 == null
    error_message = "Only the app may reach the database."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.app_from_balancer.cidr_ipv4 == null
    error_message = "Only the load balancer may reach the app."
  }
  assert {
    condition     = length(aws_fis_experiment_template.dark_zone) == 2
    error_message = "Each zone needs its own test."
  }
}

run "no_fifth_setup" {
  command = plan
  variables { setup = 5 }
  expect_failures = [var.setup]
}
