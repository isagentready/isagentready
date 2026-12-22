# Cold start of the Durable Objects

A new isolate loads the code of the API Worker before it answers the first call. The Worker and its Durable Objects are one script. Without a separate init, each object loads the modules of the whole HTTP API, also when it only counts a quota.

## The small init

`apps/api/src/worker.ts` has two inits:

- `ApiRuntime.ts` is the init of the Worker, the workflows and most objects. The deploy reads the classes and the bindings from it.
- `ObjectRuntime.ts` is the init of the objects on the path of a scan and of a tool run: `ScanAdmissionQueue`, `ScanProgressHub`, `ScanQuotaCounter`, `ScanRunnerHost`, `ToolRunLease` and `ToolRunnerHost`.

`Api.exportEntrypoints` names the init of these classes. Alchemy has no such option, so `patches/alchemy@2.0.0-beta.87.patch` adds it to the function that finds a class at run time. The deploy does not read `exportEntrypoints`: the classes, the namespaces and the stored data stay the same.

## Rules

- `ObjectRuntime.ts` must not load a module of the HTTP API or a workspace package other than `packages/scan-progress`. `test/stack/api-bundle.test.ts` reads the source maps of the bundle to check this.
- `ApiRuntime.ts` must provide the same layer for each of these classes. If not, the deploy does not create the class or its bindings.
- To add a class, add its layer to `ObjectRuntime.ts` and its name to `exportEntrypoints`. The same test compares the two lists.
- After an update of Alchemy, `tooling/patches/test/export-entrypoints.test.ts` checks the patch.

## Runtime coverage

Only the API Worker sends its coverage counters. An isolate that hosts only objects sends none, before and after this split. In an isolate that hosts both, the two inits share the modules of the objects, so each function has one counter.

## Measurements

Local `workerd` on a Linux machine, with the runtime coverage counters in the bundle, 9 new processes for each value. The time is the first call to a new object, in ms: median [min to max].

| Object | Before | After |
| --- | ---: | ---: |
| `ScanQuotaCounter` | 864 [841 to 916] | 68 [57 to 78] |
| `ToolRunnerHost` | 867 [840 to 948] | 55 [44 to 60] |
| `ScanRunnerHost` | 857 [637 to 909] | 53 [35 to 60] |
| `ScanAdmissionQueue` | 811 [651 to 976] | 56 [37 to 61] |
| `ScanProgressHub` | 631 [592 to 685] | 58 [37 to 62] |
| `ToolRunLease` | 637 [583 to 677] | 50 [35 to 64] |

A CPU profile of the first counter call before the change shows the cause. The evaluation of the modules took 873 of 992 ms. The Effect layers and the storage call together took 83 ms. The coverage counters make the code of the API about 3.5 times larger. Without them, the first call took 445 ms.
