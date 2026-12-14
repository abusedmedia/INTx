# Artifacts

An Artifacts tool uses the Worker `ARTIFACTS` binding. It does not use a Worker secret or an API token. Each instance is one Git repository. Git tokens are minted for a single write and are not stored.

Add this to `wrangler.jsonc` (and to each named environment that should store files; a named environment does not inherit it):

```jsonc
"artifacts": [
  {
    "binding": "ARTIFACTS",
    "namespace": "default"
  }
]
```

Omit `remote` during local development to use the local simulator. Set `"remote": true` on the binding only when that environment should use deployed Artifacts. Local and deployed repositories do not synchronize. Wrangler 4.145.0 or later generates the binding types.

When the binding is missing, Tools hides New Artifacts and a create or call returns an error.

Sharing Shared is one repository. Personal is one repository per person, forked from the shared repository on first use. A tool Schedule or API call has no person, so Personal returns an error. An agent schedule or API call uses the agent owner. Access Read only refuses writes. The repository name is assigned when the tool is created. Import URL is an optional https git remote used by importRemote while the repository has no commits.
