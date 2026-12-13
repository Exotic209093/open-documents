# Open Documents Agentforce kit

An optional Agentforce employee agent, **Document Assistant**, that finds Open Documents templates for a record and generates a PDF from one. It calls three invocable actions in the main package: `ODFindRecordsAction` (find a record by name), `ODFindTemplatesAction` and `ODGenerateDocumentAction`.

Install Open Documents first, then deploy and publish the agent. Full steps, inputs and outputs, and limits are in [docs/agentforce.md](../docs/agentforce.md).

| Path                                                            | What                                                                       |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `force-app/main/default/aiAuthoringBundles/Document_Assistant/` | The agent, written in Agent Script (`.agent` file)                         |
| `specs/Document_Assistant-testSpec.yaml`                        | Agentforce test spec (replace `OPPORTUNITY_ID` before use)                 |
| `sfdx-project.json`                                             | Makes this folder its own DX project, so `sf agent` commands run from here |

The kit holds no org-specific Ids, usernames or org names. Publishing the bundle creates the agent, its planner bundle and the topic and action Ids in the target org.
