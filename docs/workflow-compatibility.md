# Node identifiers and older workflows

The current internal IDs match the visible node names:

| Previous ID | Current ID | Visible name |
| --- | --- | --- |
| `CardbooruConcatenate3` | `CardbooruConcatenateX3` | Concatenate · ×3 |
| `CardbooruConcatenate4` | `CardbooruConcatenateX4` | Concatenate · ×4 |
| `CardbooruConcatenateAnima` | `CardbooruConcatenateClean` | Concatenate · Clean |
| `CardbooruConcatenateSpaces` | `CardbooruConcatenateCleanAdvanced` | Concatenate · Clean Advanced |
| `CardbooruPrompts` | `CardbooruPositiveNegative` | Cardbooru · Positive + Negative |

Older workflow IDs are migrated when loading, including nested subgraphs and legacy groups. Saving the workflow keeps the current IDs. Values, connections, and custom titles are preserved. Deprecated aliases remain registered for old API prompts and cached workflows, without adding duplicate nodes to the normal menu. Saved-image prompt reconstruction and colored preview sources accept both ID generations. The already deprecated Anima 3 nodes retain their historical behavior and IDs.

Repeated node-definition registration is ignored per constructor to avoid stacking UI callbacks or adding duplicate buttons.

[Back to the node guide](../README.md)
