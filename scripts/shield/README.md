# Shield Platform Encryption check

Repeats the check recorded in the [admin guide](../../docs/admin-guide.md#shield-platform-encryption): a scratch org with probabilistic encryption on Account Name (which also encrypts Contact names), Contact Email, Opportunity Description and Case Subject.

Scratch org only. Never run these against a sandbox or production org.

```sh
sf org create scratch --definition-file config/shield-scratch-def.json --alias od-shield --target-dev-hub <dev-hub> --duration-days 1 --wait 20
# Permission to create a tenant secret, then the secret itself
sf project deploy start --metadata-dir scripts/shield/permission --target-org od-shield
sf org assign permset --name OD_Shield_Test_Keys --target-org od-shield
sf data create record --sobject TenantSecret --values "Description='Open Documents check' Type='Data'" --target-org od-shield
# Encrypt the fields; check-encryption.apex shows when they are encrypted (it can take a minute)
sf project deploy start --metadata-dir scripts/shield/fields --target-org od-shield
sf apex run --file scripts/shield/check-encryption.apex --target-org od-shield
# Deploy the app, run the tests, then seed and verify (wait a minute between the last two for the search index)
sf project deploy start --source-dir force-app --target-org od-shield
sf org assign permset --name Open_Documents_Admin --target-org od-shield
sf apex run test --target-org od-shield --code-coverage --result-format human --wait 30
sf apex run --file scripts/shield/seed-check.apex --target-org od-shield
sf apex run --file scripts/shield/verify-check.apex --target-org od-shield
sf org delete scratch --target-org od-shield --no-prompt
```

`verify-check.apex` prints one `OD_SHIELD` debug line per check: Find Records by Name on Account, Contact and Case, the Studio record picker, the Generate card's prepare step, server-side generation and generate-and-email.
