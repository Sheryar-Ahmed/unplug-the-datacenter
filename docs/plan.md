# Plan and predictions

Written on 2026-12-28, before the code existed.

## The four setups

| # | Setup | What is added | Per month |
|---|---|---|---|
| 1 | One of everything | One copy of the app and one small Postgres, in the same data center | $49 |
| 2 | Two app copies | A second copy of the app in another data center | $59 |
| 3 | Standby database | A second Postgres in the other data center that takes over (RDS Multi-AZ) | $73 |
| 4 | Aurora | Two app copies, and Aurora with one writer and one reader | $154 |

"Data center" means what AWS calls an Availability Zone: one or more data centers that fail separately from the others.

Prices are AWS list prices for us-east-1 from December 2026, for 730 hours. Traffic, logs and tax are not included. [How they add up](#how-the-prices-add-up)

## The five events

| Event | How we cause it |
|---|---|
| Nothing | A control run |
| The app crashes | We stop one copy of the app |
| The database restarts | We restart it, and let the standby or the reader take over where there is one |
| A data center goes dark | AWS Fault Injection Service cuts the network of one zone for 5 minutes. We take the zone with the main database, which is the worst case |
| Somebody deletes the orders table | We drop it. Then we restore the backup to the moment before and move the shop to it |

## What we count

A program outside AWS sends 10 orders per second and keeps its own list.

- **Offline:** the number of seconds in which at least half of the orders failed.
- **Failed:** the customer saw an error, or waited 5 seconds.
- **Lost:** the shop said "thank you", but the order is not in the database at the end. This is the worst kind.

## What we expect

Time offline:

| Event | 1. One of everything | 2. Two app copies | 3. Standby database | 4. Aurora |
|---|---|---|---|---|
| Nothing | 0 | 0 | 0 | 0 |
| The app crashes | 1 to 2 minutes | under 10 s | under 10 s | under 10 s |
| The database restarts | 0.5 to 2 minutes | 0.5 to 2 minutes | 1 to 2 minutes | under 1 minute |
| A data center goes dark | 5 minutes or more | 5 minutes or more | 1 to 3 minutes | under 1 minute |
| The table is deleted | 15 to 45 minutes | 15 to 45 minutes | 15 to 45 minutes | 15 to 45 minutes |

AWS says that the standby usually takes over in 60 to 120 seconds, and Aurora's reader in under 60.

We expect 0 lost orders everywhere, except for up to a few seconds of orders right before the table was deleted.

## The claims

Each claim holds only if it is true in every run.

| # | Claim | Holds if |
|---|---|---|
| 1 | Two app copies with one database is not high availability | In the dark data center, setup 2 is offline for at least 4 of the 5 minutes |
| 2 | A standby database is what gets you through | In the dark data center, setups 3 and 4 are offline for less than 3.5 minutes |
| 3 | Money does not protect you from a deleted table | After the table is deleted, all four setups are offline for more than 10 minutes |
| 4 | "Thank you" means saved | No order is lost when the app crashes, the database restarts or a data center goes dark |
| 5 | A second app copy hides a crash | When the app crashes, setup 1 is offline for at least 30 seconds, and setups 2, 3 and 4 for less than 10 |

We think claim 2 is the most likely to fail. AWS lists lost network contact as a reason for the standby to take over, but we do not know if our way of cutting the network is noticed as that. If the standby does not take over by itself, we will say so.

## Rules for the runs

- Everything is created for a test and deleted right after it.
- A run is thrown away if the control run before it failed any order, or if the orders were sent more than 0.5 seconds late.
- We show the lowest and the highest run, not only the average.
- These predictions stay as they are. What really happened is added below them.

## How the prices add up

Per hour, before multiplying by 730:

- One copy of the app: 0.25 ARM vCPU x $0.03238 + 0.5 GB x $0.00356, plus $0.005 for its public address
- Load balancer: $0.0225, plus 2 public addresses x $0.005. Its usage fee is extra
- Postgres on db.t4g.micro: $0.016, or $0.032 with a standby
- Aurora on db.t4g.medium: 2 x $0.073
- 20 GB of storage per month: $2.30, with a standby $4.60, for Aurora $2.00
