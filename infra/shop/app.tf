data "aws_iam_role" "start_app" {
  name = "utd-start-app"
}

resource "aws_lb" "shop" {
  name                       = local.name
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.balancer.id]
  subnets                    = aws_subnet.app[*].id
  drop_invalid_header_fields = true
}

resource "aws_lb_target_group" "shop" {
  name                 = local.name
  port                 = 8080
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = aws_vpc.shop.id
  deregistration_delay = 10

  # A dead copy gets no more orders after about 10 seconds.
  health_check {
    path                = "/health"
    interval            = 5
    timeout             = 2
    healthy_threshold   = 2
    unhealthy_threshold = 2
  }
}

# Plain HTTP: the orders are made up, and HTTPS would need a domain.
resource "aws_lb_listener" "shop" {
  load_balancer_arn = aws_lb.shop.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.shop.arn
  }
}

resource "aws_cloudwatch_log_group" "shop" {
  name              = "/utd/${local.name}"
  retention_in_days = 1
}

resource "aws_ecs_cluster" "shop" {
  name = local.name
}

resource "aws_ecs_task_definition" "shop" {
  family                   = local.name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = data.aws_iam_role.start_app.arn

  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }

  container_definitions = jsonencode([{
    name                   = "shop"
    image                  = var.image
    essential              = true
    readonlyRootFilesystem = true
    portMappings           = [{ containerPort = 8080, protocol = "tcp" }]
    environment = [
      { name = "DB_HOST", value = local.database_host },
      { name = "DB_NAME", value = "shop" },
      { name = "DB_USER", value = "shop" },
      { name = "DB_CA_FILE", value = "/srv/aws-databases.pem" },
    ]
    secrets = [{ name = "DB_PASSWORD", valueFrom = "${local.database_secret}:password::" }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.shop.name
        awslogs-region        = "us-east-1"
        awslogs-stream-prefix = "shop"
      }
    }
  }])
}

resource "aws_ecs_service" "shop" {
  name            = "shop"
  cluster         = aws_ecs_cluster.shop.id
  task_definition = aws_ecs_task_definition.shop.arn
  launch_type     = "FARGATE"
  desired_count   = local.setup.app_copies

  network_configuration {
    # One copy sits next to the database. Two copies are spread over both zones.
    subnets          = local.setup.app_copies == 1 ? [aws_subnet.app[0].id] : aws_subnet.app[*].id
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = true
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.shop.arn
    container_name   = "shop"
    container_port   = 8080
  }

  wait_for_steady_state = true
  depends_on = [
    aws_lb_listener.shop,
    aws_rds_cluster_instance.aurora,
    aws_route_table_association.app,
    aws_vpc_security_group_egress_rule.app_to_aws,
    aws_vpc_security_group_egress_rule.app_to_database,
  ]
}
