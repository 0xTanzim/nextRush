# Spec Delta

## ADDED Requirements

### Requirement: Two-machine benchmark runs pin server and client independently on their own VMs

In a two-machine benchmark run, the server process SHALL be pinned only within the server VM and the load generator only within the client VM. The single-host disjoint core split (server cores disjoint from client cores on one machine) SHALL NOT be applied across machines. Each side SHALL reserve at most one core for OS and interrupt work and SHALL record the resulting pinning in the run metadata.

#### Scenario: Server VM uses more than one physical core

- **WHEN** a two-machine benchmark runs on a server VM with at least two physical cores
- **THEN** the recorded server pin spans more than one physical core, and the report metadata states the server pin actually used

#### Scenario: Client VM load generator is not confined to one core

- **WHEN** a two-machine benchmark runs on a client VM with at least four logical CPUs
- **THEN** the load generator is pinned to more than one CPU and its thread count matches the pinned CPU count, instead of the single-core pin inherited from the single-host split

#### Scenario: Single-host runs keep the disjoint split

- **WHEN** a benchmark runs server and client on the same machine
- **THEN** server and client remain pinned to disjoint physical cores as before

### Requirement: Client-saturated cells are excluded from scoring instead of failing the whole profile

Publishability SHALL be evaluated per cell: client-saturated runs (busy above the configured ceiling) SHALL be excluded from scoring with counts disclosed, and SHALL NOT contribute to rankings or headline claims. A run is publishable only when every scored cell retains at least one unsaturated run.

#### Scenario: Saturated runs are excluded and counted

- **WHEN** a publishable-profile run contains runs above the client CPU ceiling
- **THEN** those runs are excluded from every scored cell and the report discloses how many runs were excluded for client saturation

#### Scenario: A cell with only saturated runs blocks publishability

- **WHEN** every run of some framework/scenario/concurrency cell exceeds the client CPU ceiling
- **THEN** the run is marked not publishable with a reason naming that cell, even if all other cells are unsaturated

#### Scenario: Unsaturated profile remains publishable

- **WHEN** every run of every scored cell is at or below the client CPU ceiling
- **THEN** the client-saturation criterion does not reject the run

### Requirement: Reports do not render percentile columns the load tool did not measure

A generated benchmark report SHALL NOT render p95 or p99.9 columns for wrk-measured cells, because wrk does not report those percentiles. Percentile columns SHALL appear only for tools and cells that actually measured them (for example open-loop oha cells), and a column that is N/A for every framework in a table SHALL be omitted from that table.

#### Scenario: Main wrk tables omit unmeasured percentile columns

- **WHEN** a report renders main wrk scenario tables
- **THEN** no p95 or p99.9 column appears in those tables

#### Scenario: Rate-sweep tables keep measured percentiles

- **WHEN** a report renders open-loop rate-sweep tables measured with oha
- **THEN** the measured percentiles for those cells, including p99 and p99.9, are shown
