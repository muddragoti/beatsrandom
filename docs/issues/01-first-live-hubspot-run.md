# Try the HubSpot pull on a real test account

The pull has only met a stand-in server. Run it on a HubSpot developer test account with a few hundred contacts.

**Done when:** the README warning is replaced by what was tried, and any difference from the stand-in in `test/cli.test.ts` is copied into it. Pay attention to the largest batch that a read with history allows, and to merged contacts: the pull finds them through the property `hs_merged_object_ids`, a name taken from HubSpot community posts and not from its reference.
