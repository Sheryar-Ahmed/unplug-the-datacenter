# Running it on AWS

This costs money. The whole experiment is planned at about $45, and the first try with two setups at about $5. Use an AWS account that has nothing else in it, because the test role may delete things.

## Once

1. **Create the AWS account** and turn on two-step sign-in (MFA) for it.
2. **Prepare the account.** Sign in, choose the region *US East (N. Virginia)*, open CloudShell and run:

   ```
   git clone https://github.com/Sheryar-Ahmed/unplug-the-datacenter.git
   bash unplug-the-datacenter/scripts/prepare-account.sh
   ```

   It asks for an email address for cost warnings, shows what it will make, and waits for your "yes".
3. **Prepare GitHub.** On your own computer: `bash scripts/prepare-github.sh OWNER/REPO`
4. **Tell GitHub where the account is.** In the repository settings, under *Secrets and variables* → *Actions*, add the two secrets that step 2 printed: `AWS_ACCOUNT_ID` and `AWS_STATE_BUCKET`. They are not passwords, but they do not belong in public logs.
5. **Switch it on.** On the same page, add the variable `AWS_READY` with the value `yes`. Before that, no workflow talks to AWS.

There is no AWS key anywhere. GitHub gets a pass for at most 3 hours, for this repository only.

## A test

1. Start *Clean up AWS* once by hand. If it is green, the safety net works.
2. Start *Run on AWS* and approve it. The results are on the page of the run.

Every run deletes what it made, also when it fails. *Clean up AWS* looks again every hour and deletes every run that is older than 3 hours. If something cannot be deleted, it fails and GitHub sends you an email. **Read that email: something is still costing money.**

GitHub stops hourly jobs in a repository after 60 days without a change. So check that *Clean up AWS* is still on before you start a new test.

## When you are done

Remove the variable `AWS_READY`. What stays in the account is an almost empty bucket, and it costs less than a cent per month.
