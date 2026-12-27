# Bloom

## Code Review Rules

- Preserve the existing object-oriented architecture.
- Respect the FileEditor and FileContent abstractions.
- Avoid unnecessary dependencies and special cases.
- Flag writes that could truncate a configuration file or overwrite unrelated values. Preserve comments and formatting where supported.
- Verify that validation or staging failures leave destinations, backups, and saved selections unchanged.
- Check that each petal backs up the exact pre-edit bytes before writing its destination. Flag changes that make recovery harder after a partial apply.
- Clean up temporary working copies on success and failure, keeping backups available for recovery.
- Flag behavioral changes without adequate tests.
- Prioritize actual bugs and regressions over stylistic preferences.
