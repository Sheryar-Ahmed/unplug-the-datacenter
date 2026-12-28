# The newest version 17 of each kind of Postgres.
data "aws_rds_engine_version" "postgres" {
  engine  = local.setup.aurora ? "aurora-postgresql" : "postgres"
  version = "17"
  latest  = true
}

resource "aws_db_subnet_group" "shop" {
  name       = local.name
  subnet_ids = aws_subnet.database[*].id
}

# Setups 1, 2 and 3
resource "aws_db_instance" "postgres" {
  count          = local.setup.aurora ? 0 : 1
  identifier     = local.name
  engine         = data.aws_rds_engine_version.postgres.engine
  engine_version = data.aws_rds_engine_version.postgres.version_actual
  instance_class = "db.t4g.micro"

  allocated_storage = 20
  storage_type      = "gp3"
  storage_encrypted = true

  # With a standby, AWS decides which zone has the main database.
  multi_az          = local.setup.standby
  availability_zone = local.setup.standby ? null : aws_subnet.database[0].availability_zone

  db_name                     = "shop"
  username                    = "shop"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.shop.name
  vpc_security_group_ids      = [aws_security_group.database.id]
  publicly_accessible         = false

  backup_retention_period    = 1
  auto_minor_version_upgrade = false
  apply_immediately          = true

  # Everything here is thrown away after the test.
  skip_final_snapshot      = true
  delete_automated_backups = true
}

# Setup 4
resource "aws_rds_cluster" "aurora" {
  count              = local.setup.aurora ? 1 : 0
  cluster_identifier = local.name
  engine             = data.aws_rds_engine_version.postgres.engine
  engine_version     = data.aws_rds_engine_version.postgres.version_actual
  storage_encrypted  = true

  database_name               = "shop"
  master_username             = "shop"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.shop.name
  vpc_security_group_ids      = [aws_security_group.database.id]

  backup_retention_period = 1
  apply_immediately       = true

  skip_final_snapshot      = true
  delete_automated_backups = true
}

resource "aws_rds_cluster_instance" "aurora" {
  count                      = local.setup.aurora ? 2 : 0
  identifier                 = "${local.name}-${count.index}"
  cluster_identifier         = aws_rds_cluster.aurora[0].id
  engine                     = aws_rds_cluster.aurora[0].engine
  instance_class             = "db.t4g.medium"
  availability_zone          = aws_subnet.database[count.index].availability_zone
  publicly_accessible        = false
  auto_minor_version_upgrade = false
}

locals {
  database_host   = local.setup.aurora ? aws_rds_cluster.aurora[0].endpoint : aws_db_instance.postgres[0].address
  database_secret = local.setup.aurora ? aws_rds_cluster.aurora[0].master_user_secret[0].secret_arn : aws_db_instance.postgres[0].master_user_secret[0].secret_arn
}
