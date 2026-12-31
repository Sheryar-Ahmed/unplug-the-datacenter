# What happens to your shop when a data center goes dark?

Every step of extra safety on AWS costs more per month. What does each step really buy you?

We build the same small shop four times, from $49 to $154 per month. Then we break each one in the same ways and count the orders that fail or disappear.

**Nothing is measured yet.** The [plan and the predictions](docs/plan.md) come first, then the code, then the numbers.

## Try it without AWS

You need Docker and Node 24.

```
npm ci
docker compose up --build --detach --wait shop
node customers/run.ts --seconds 30
```

While the orders come in, kill the database in a second terminal: `docker compose kill --signal KILL database`. Start it again with `docker compose start database`. The result shows how many orders failed, how many were lost, and for how many seconds the shop was offline.

## What is here

- `shop/`: a small shop that says "thank you" only after Postgres has saved the order
- `customers/`: sends the orders and counts what happened to them
- `experiment/`: creates a setup on AWS, breaks it, counts, checks the claims and deletes everything
- `infra/shop/`: Terraform for the four setups, and for cutting the network of a data center
- `infra/account/`: Terraform for the AWS account: a budget, and a way in for GitHub without any stored key

The Terraform is tested against a pretend AWS. It has not created anything real yet. [How to run it on AWS](docs/aws-setup.md)
