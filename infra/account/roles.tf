# Two roles for GitHub: one runs the tests, and you approve every use of it. The
# other cleans up every hour without asking, so it can only look and delete.
# Neither can create or change a role. Otherwise it could give itself more rights.

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "github_may_enter" {
  for_each = toset(["aws", "aws-cleanup"])
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    # Only jobs in this environment of this repository, never a stranger's pull request.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.repository}:environment:${each.key}"]
    }
    # And only from the main branch.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:ref"
      values   = ["refs/heads/main"]
    }
  }
}

resource "aws_iam_role" "github" {
  name                 = "utd-github"
  assume_role_policy   = data.aws_iam_policy_document.github_may_enter["aws"].json
  max_session_duration = 3 * 60 * 60
}

data "aws_iam_policy_document" "github" {
  # Most of these cannot be limited to one project, so the account must be empty.
  statement {
    sid = "TheServicesOfTheTest"
    actions = [
      "ec2:*",
      "ecs:*",
      "elasticloadbalancing:*",
      "fis:*",
      "logs:*",
      "rds:*",
    ]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "aws:RequestedRegion"
      values   = ["us-east-1"]
    }
  }

  # The test needs no servers, and only the two database sizes in the plan.
  statement {
    sid       = "NoServers"
    effect    = "Deny"
    actions   = ["ec2:RunInstances", "ec2:RequestSpot*", "ec2:CreateFleet", "ec2:CreateNatGateway", "ec2:Purchase*", "rds:Purchase*"]
    resources = ["*"]
  }
  statement {
    sid       = "OnlySmallDatabases"
    effect    = "Deny"
    actions   = ["rds:CreateDBInstance", "rds:ModifyDBInstance", "rds:RestoreDBInstance*"]
    resources = ["*"]
    condition {
      test     = "ForAnyValue:StringNotEquals"
      variable = "rds:DatabaseClass"
      values   = ["db.t4g.micro", "db.t4g.medium"]
    }
  }

  statement {
    sid       = "TheImage"
    actions   = ["ecr:*"]
    resources = [aws_ecr_repository.shop.arn]
  }
  statement {
    sid       = "TheImageLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  statement {
    sid       = "TheState"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]
  }
  statement {
    sid       = "TheStateFiles"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.state.arn}/runs/*"]
  }

  # AWS makes the database password. GitHub can start that, but not read it.
  statement {
    sid       = "MakeThePassword"
    actions   = ["secretsmanager:CreateSecret", "secretsmanager:TagResource"]
    resources = ["arn:aws:secretsmanager:us-east-1:${local.account}:secret:rds!*"]
  }
  statement {
    sid       = "FindTheDefaultKey"
    actions   = ["kms:DescribeKey"]
    resources = ["*"]
  }

  statement {
    sid       = "HandOverTheRoles"
    actions   = ["iam:GetRole", "iam:PassRole"]
    resources = [aws_iam_role.start_app.arn, aws_iam_role.cut_network.arn]
  }
  statement {
    sid       = "RolesThatAwsMakesForItself"
    actions   = ["iam:CreateServiceLinkedRole"]
    resources = ["*"]
    condition {
      test     = "StringEquals"
      variable = "iam:AWSServiceName"
      values   = ["ecs.amazonaws.com", "elasticloadbalancing.amazonaws.com", "fis.amazonaws.com", "rds.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "github" {
  name   = "run-the-tests"
  role   = aws_iam_role.github.id
  policy = data.aws_iam_policy_document.github.json
}

resource "aws_iam_role" "cleanup" {
  name                 = "utd-cleanup"
  assume_role_policy   = data.aws_iam_policy_document.github_may_enter["aws-cleanup"].json
  max_session_duration = 3 * 60 * 60
}

data "aws_iam_policy_document" "cleanup" {
  statement {
    sid = "Look"
    actions = [
      "ec2:Describe*",
      "ecs:Describe*",
      "ecs:List*",
      "elasticloadbalancing:Describe*",
      "fis:Get*",
      "fis:List*",
      "logs:Describe*",
      "logs:List*",
      "rds:Describe*",
      "rds:List*",
    ]
    resources = ["*"]
  }
  statement {
    sid = "Delete"
    actions = [
      "ec2:DeleteInternetGateway",
      "ec2:DeleteNetworkAcl",
      "ec2:DeleteNetworkInterface",
      "ec2:DeleteRoute",
      "ec2:DeleteRouteTable",
      "ec2:DeleteSecurityGroup",
      "ec2:DeleteSubnet",
      "ec2:DeleteVpc",
      "ec2:DetachInternetGateway",
      "ec2:DetachNetworkInterface",
      "ec2:DisassociateAddress",
      "ec2:DisassociateRouteTable",
      "ec2:RevokeSecurityGroupEgress",
      "ec2:RevokeSecurityGroupIngress",
      "ecs:DeleteCluster",
      "ecs:DeleteService",
      "ecs:DeregisterTaskDefinition",
      "ecs:StopTask",
      # Terraform sets the number of app copies to 0 before it deletes them.
      "ecs:UpdateService",
      "elasticloadbalancing:Delete*",
      "fis:DeleteExperimentTemplate",
      "fis:StopExperiment",
      "logs:DeleteLogGroup",
      "rds:DeleteDBCluster",
      "rds:DeleteDBClusterAutomatedBackup",
      "rds:DeleteDBInstance",
      "rds:DeleteDBInstanceAutomatedBackup",
      "rds:DeleteDBSubnetGroup",
    ]
    resources = ["*"]
  }
  statement {
    sid       = "TheState"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]
  }
  statement {
    sid       = "TheStateFiles"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.state.arn}/runs/*"]
  }
  statement {
    sid       = "FindTheRoles"
    actions   = ["iam:GetRole"]
    resources = [aws_iam_role.start_app.arn, aws_iam_role.cut_network.arn]
  }
}

resource "aws_iam_role_policy" "cleanup" {
  name   = "look-and-delete"
  role   = aws_iam_role.cleanup.id
  policy = data.aws_iam_policy_document.cleanup.json
}

data "aws_iam_policy_document" "service_may_enter" {
  for_each = toset(["ecs-tasks", "fis"])
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["${each.key}.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account]
    }
  }
}

# Starts the app: fetches the image and the database password, writes the logs.
resource "aws_iam_role" "start_app" {
  name               = "utd-start-app"
  assume_role_policy = data.aws_iam_policy_document.service_may_enter["ecs-tasks"].json
}

resource "aws_iam_role_policy_attachment" "start_app" {
  role       = aws_iam_role.start_app.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "read_password" {
  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = ["arn:aws:secretsmanager:us-east-1:${local.account}:secret:rds!*"]
  }
}

resource "aws_iam_role_policy" "read_password" {
  name   = "read-the-database-password"
  role   = aws_iam_role.start_app.id
  policy = data.aws_iam_policy_document.read_password.json
}

# Cuts the network of a zone, and gives it back.
resource "aws_iam_role" "cut_network" {
  name               = "utd-cut-network"
  assume_role_policy = data.aws_iam_policy_document.service_may_enter["fis"].json
}

resource "aws_iam_role_policy_attachment" "cut_network" {
  role       = aws_iam_role.cut_network.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSFaultInjectionSimulatorNetworkAccess"
}
