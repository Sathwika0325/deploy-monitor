# How each sls- repo deploys to prod

Scanned 2026-12-10 from the repos' own files (GitHub read access). "Confirmed" means the deploy file was read.
"Likely" means the repo has a CDK app and no deploy workflow, and was not opened further.

## Case 1: GitHub Actions workflow, `main` deploys to prod (trackable from GitHub)

| Repo | Workflow | Notes |
|---|---|---|
| sls-loyalty-system | aws-deploy.yml | Confirmed: `main` -> stage `prod`, `develop` -> `stage` |
| sls-ledger-api | deploy.yml | Confirmed: `main` -> `prod`. Default branch is `develop` |
| sls-instant-proof-service | aws-deploy.yml | Same template; `main` default |
| sls-admin-by-request | aws-deploy.yml | Same template |
| sls-ai-chatbot | aws-deploy.yml | Same template |
| sls-product-feed | aws-deploy.yml, ci.yml | Same template |
| sls-event-handler | aws-deploy.yml | Same template |
| sls-file-manager | aws-deploy.yml | Same template |
| sls-order-shipments-api | deploy.yml | Serverless template like sls-ledger-api; default branch `develop` |
| sls-ledger-automation | deploy.yml | Serverless template; default branch `develop` |
| sls-api-token-validator | deploy.yml | Serverless template; default branch `develop` |

## Case 2: separate deployment through AWS CodePipeline (NOT visible in GitHub Actions)

A merge to `develop` runs the Test pipeline (TstB, Stg). A merge to `main` runs the Prod pipeline.
The Prod pipeline waits at a manual approval step, so a merge to `main` is not yet a prod deploy.
Pipeline name pattern, confirmed in sls-pricing-engine: `CiCd-Prv-UE1-<Service>-ProdPipeline`.

| Repo | Evidence |
|---|---|
| sls-pricing-engine | Confirmed: `infra/src/pipeline-stack.ts`, `main` -> Prod pipeline, `ManualApprovalStep` |
| sls-pc-queue | Confirmed: `cdk/lib/cdk-pipeline-stack.ts`, `ManualApprovalStep` |
| sls-stockfulfillment-queue | Confirmed: `cdk/lib/stockfulfillment-queue-pipeline-stack.ts`, `ManualApprovalStep` |
| sls-site-settings | Confirmed: `cdk/lib/site-settings-cdk-pipeline-stack.ts`, `ManualApprovalStep` |
| sls-pdp-product-configuration | Confirmed: `cdk/lib/stages.ts`, one CodePipeline per long-lived branch |
| sls-site-service | Confirmed: `cdk/lib/stages.ts`, one CodePipeline per long-lived branch |
| sls-custom-quotes-ui | Confirmed: `infra/lib/infra-stack.ts`, CodePipeline with `PipelineNotificationEvents` |
| sls-admin-order-details | Confirmed: `infra/lib/pipeline-stack.ts` |
| sls-follower-queue, sls-prepress-queue, sls-shipping-engine, sls-product-sets, sls-supplier-service, sls-custom-quotes-service, sls-production-queue | Likely: CDK app, no deploy workflow (only PR or test workflows) |

## Case 3: no deploy file found, deployment route unknown

sls-order-items-api, sls-order-items-ui, sls-order-header-ui, sls-order-notes-ui, sls-order-activity-log-ui,
sls-order-summary, sls-instant-proof. Ask the owners how these ship.

## Archived or demo (ignore)

sls-yotpo-order-integration, sls-order-pricing-api, sls-order-notes-api, sls-order-activity-log-api (archived),
sls-lambda-java-demo.

## What this explains in the monitor today

`repos.json` still lists sls-supplier-service (`aws-deploy.yml`) and sls-site-service (`aws_deploy.yml`). Neither repo has
that workflow any more, and their last seen deploys in `state.json` are old. They moved to CodePipeline, so the monitor
goes quiet for them even though they deploy. The same is probably true of others in the list.
