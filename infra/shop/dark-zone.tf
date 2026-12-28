data "aws_iam_role" "cut_network" {
  name = "utd-cut-network"
}

# One prepared test for each zone. Which one we start depends on where the main
# database is at that moment.
resource "aws_fis_experiment_template" "dark_zone" {
  for_each    = { for i, zone in var.zones : zone => i }
  description = "${local.name}: ${each.key} goes dark"
  role_arn    = data.aws_iam_role.cut_network.arn
  tags        = { Name = "${local.name}-${each.key}" }

  target {
    name           = "zone"
    resource_type  = "aws:ec2:subnet"
    selection_mode = "ALL"
    resource_arns  = [aws_subnet.app[each.value].arn, aws_subnet.database[each.value].arn]
  }

  action {
    name      = "cut-network"
    action_id = "aws:network:disrupt-connectivity"
    parameter {
      key   = "scope"
      value = "all"
    }
    parameter {
      key   = "duration"
      value = "PT5M"
    }
    target {
      key   = "Subnets"
      value = "zone"
    }
  }

  stop_condition {
    source = "none"
  }
}
