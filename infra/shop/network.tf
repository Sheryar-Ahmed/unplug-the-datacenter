resource "aws_vpc" "shop" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_hostnames = true
  tags                 = { Name = local.name }
}

resource "aws_internet_gateway" "shop" {
  vpc_id = aws_vpc.shop.id
}

# The app copies have public addresses, because a NAT gateway would cost more
# than all of setup 1. Only the load balancer can reach them.
resource "aws_subnet" "app" {
  count                = 2
  vpc_id               = aws_vpc.shop.id
  cidr_block           = "10.0.${count.index}.0/24"
  availability_zone_id = var.zones[count.index]
  tags                 = { Name = "${local.name}-app-${count.index}" }
}

resource "aws_route_table" "app" {
  vpc_id = aws_vpc.shop.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.shop.id
  }
}

resource "aws_route_table_association" "app" {
  count          = 2
  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.app.id
}

# No route to the internet.
resource "aws_subnet" "database" {
  count                = 2
  vpc_id               = aws_vpc.shop.id
  cidr_block           = "10.0.${count.index + 10}.0/24"
  availability_zone_id = var.zones[count.index]
  tags                 = { Name = "${local.name}-database-${count.index}" }
}

# Who may talk to whom: internet -> load balancer -> app -> database.
resource "aws_security_group" "balancer" {
  name_prefix = "${local.name}-balancer-"
  description = "Load balancer"
  vpc_id      = aws_vpc.shop.id
}

resource "aws_security_group" "app" {
  name_prefix = "${local.name}-app-"
  description = "App copies"
  vpc_id      = aws_vpc.shop.id
}

resource "aws_security_group" "database" {
  name_prefix = "${local.name}-database-"
  description = "Database"
  vpc_id      = aws_vpc.shop.id
}

resource "aws_vpc_security_group_ingress_rule" "balancer_from_internet" {
  security_group_id = aws_security_group.balancer.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
}

resource "aws_vpc_security_group_egress_rule" "balancer_to_app" {
  security_group_id            = aws_security_group.balancer.id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
}

resource "aws_vpc_security_group_ingress_rule" "app_from_balancer" {
  security_group_id            = aws_security_group.app.id
  referenced_security_group_id = aws_security_group.balancer.id
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
}

# To fetch the image and the database password, and to write logs.
resource "aws_vpc_security_group_egress_rule" "app_to_aws" {
  security_group_id = aws_security_group.app.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "app_to_database" {
  security_group_id            = aws_security_group.app.id
  referenced_security_group_id = aws_security_group.database.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_ingress_rule" "database_from_app" {
  security_group_id            = aws_security_group.database.id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}
