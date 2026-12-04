# Architecture and Execution-Path Map

**Project/repository:**  
**Revision/commit:**  
**Date:**  
**Owner:**  
**Scope/workload:**  
**Status:** Draft / Verified / Stale

## 1. Contract and workload

- User-visible operation:
- Correctness/API/security constraints:
- Input distributions and sizes:
- Arrival pattern/concurrency:
- Success/error/cancel/timeout paths:
- Primary metric and guardrails:

## 2. Environment boundaries

| Layer | Verified fact | Version/configuration | Source/evidence | Unknowns |
|---|---|---|---|---|
| Language/compiler | | | | |
| Build/linker | | | | |
| Runtime/GC/JIT | | | | |
| OS/kernel | | | | |
| CPU/ISA/topology | | | | |
| Memory/NUMA/page | | | | |
| Container/VM/cgroups | | | | |
| Storage/NIC | | | | |
| GPU/accelerator | | | | |

## 3. Architecture graph

```text
[Entry] -> [Boundary] -> [Core operation] -> [Resource/OS/device] -> [Completion]
```

Replace with actual components and label synchronous, async, queue and ownership edges.

## 4. Lifecycle and cost inventory

| Stage | Build/startup/first-use/steady/failure | Source path/symbol | Work and scaling | Allocation/data movement | Wait/resource boundary | Evidence/status |
|---|---|---|---|---|---|---|
| | | | | | | |

## 5. Ownership and lifetime

| Resource/data | Creator | Owner | Borrowers/aliases | Lifetime end | Cleanup on failure/cancel | Bound |
|---|---|---|---|---|---|---|
| | | | | | | |

## 6. Execution-path variants

- Hot success path:
- Miss/rejection path:
- Error path:
- Cancellation/disconnect:
- Streaming/slow consumer:
- Saturation/overload:
- Shutdown/recovery:

## 7. Unknowns and validation

| Unknown | Why it matters | Evidence needed | Owner/next action | Priority |
|---|---|---|---|---|
| | | | | |

**Staleness rule:** Revalidate source paths, symbols, runtime versions and diagrams against the current revision before relying on this map.
