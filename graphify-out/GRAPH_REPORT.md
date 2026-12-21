# Graph Report - LifeGame2  (2026-12-21)

## Corpus Check
- 60 files · ~39,834 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 12 file(s) not represented in the graph (top: (none) 9, .example 1, .toml 1)

## Summary
- 439 nodes · 1238 edges · 28 communities (16 shown, 12 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 2 edges (avg confidence: 0.7)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `0dcd36e4`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Database Schema & RLS
- useAuth
- FocusPage.tsx
- Navigation & Page Routing
- Node Platform & Build Tools
- dependencies
- TypeScript Configuration
- steps
- Background Tasks & Scripts
- devDependencies
- manifest.json
- Antigravity Rules for INABA // SECOND BRAIN
- Vite Node TypeScript Config
- Core Architecture & System Spec
- package.json
- Vite Environment Types
- Focus Module
- Inbox & Quick Capture
- Library & Knowledge Graphs
- Reflect & Stoic Practice
- Global Search Omnibar
- scripts
- @tiptap/pm@^2.10.4
- react-dom
- typescript@^5.6.3
- vite

## God Nodes (most connected - your core abstractions)
1. `useAuth()` - 48 edges
2. `react` - 28 edges
3. `Button` - 26 edges
4. `markSupabaseOffline()` - 22 edges
5. `markSupabaseOnline()` - 22 edges
6. `isAppOffline()` - 20 edges
7. `isNetworkError()` - 20 edges
8. `useInbox()` - 19 edges
9. `enqueueSyncOperation()` - 18 edges
10. `lucide-react` - 17 edges

## Surprising Connections (you probably didn't know these)
- `Core Module: Home & Today Priorities` --embodies--> `Philosophy: Stoicism & Anti-Overhead Minimalism`  [INFERRED]
  src/pages/HomePage.tsx → INABA_RULES.md
- `INABA System Rules & Specifications` --architects--> `Supabase PostgreSQL Database Architecture & RLS`  [EXTRACTED]
  INABA_RULES.md → supabase/migrations/20261107000000_inaba_init.sql
- `Header()` --calls--> `useAuth()`  [EXTRACTED]
  src/components/layout/Header.tsx → src/context/AuthContext.tsx
- `Sidebar()` --calls--> `useAuth()`  [EXTRACTED]
  src/components/layout/Sidebar.tsx → src/context/AuthContext.tsx
- `AuthContextType` --references--> `Profile`  [EXTRACTED]
  src/context/AuthContext.tsx → src/types/database.ts

## Import Cycles
- None detected.

## Communities (28 total, 12 thin omitted)

### Community 0 - "Database Schema & RLS"
Cohesion: 0.07
Nodes (52): idx_areas_sort, idx_areas_user, idx_attachments_parent, idx_attachments_user, idx_calendar_range, idx_calendar_user, idx_inbox_processed, idx_inbox_user (+44 more)

### Community 1 - "useAuth"
Cohesion: 0.11
Nodes (54): RFC-4122, @supabase/supabase-js@^2.47.10, @supabase/supabase-js, @tanstack/react-query, AuthContext, AuthContextType, AuthProvider(), useAuth() (+46 more)

### Community 2 - "FocusPage.tsx"
Cohesion: 0.13
Nodes (26): StatusPillProps, CalendarItem, CalendarView(), FocusPage(), FocusTab, formatHourLabel(), HOURS, TaskRow() (+18 more)

### Community 3 - "Navigation & Page Routing"
Cohesion: 0.09
Nodes (65): date-fns, lucide-react, react, react-router-dom, App(), Button, ButtonProps, ConfirmDialog() (+57 more)

### Community 4 - "Node Platform & Build Tools"
Cohesion: 0.10
Nodes (18): configFile, __dirname, ensureWatcherRunning(), __filename, log(), nosleepScript, projectRoot, watcherScript (+10 more)

### Community 5 - "dependencies"
Cohesion: 0.12
Nodes (16): dependencies, clsx@^2.1.1, date-fns@^4.1.0, idb-keyval@^6.3.0, lucide-react@^0.468.0, react@^18.3.1, react-router-dom@^6.28.0, @tanstack/react-query@^5.62.7 (+8 more)

### Community 6 - "TypeScript Configuration"
Cohesion: 0.10
Nodes (19): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+11 more)

### Community 7 - "steps"
Cohesion: 0.06
Nodes (31): concurrency, cancel-in-progress, group, environment, runs-on, steps, VITE_SUPABASE_ANON_KEY, VITE_SUPABASE_URL (+23 more)

### Community 8 - "Background Tasks & Scripts"
Cohesion: 0.31
Nodes (17): disable_auto_sleep(), enable_auto_sleep(), finish_task(), get_config_value(), is_caffeinate_running(), notify(), play_alert_sound(), put_mac_to_sleep() (+9 more)

### Community 9 - "devDependencies"
Cohesion: 0.13
Nodes (15): devDependencies, autoprefixer@^10.4.20, postcss@^8.4.49, tailwindcss@^3.4.16, @types/node@^22.10.1, @types/react@^18.3.12, @types/react-dom@^18.3.1, @vitejs/plugin-react@^4.3.4 (+7 more)

### Community 10 - "manifest.json"
Cohesion: 0.20
Nodes (9): background_color, description, display, icons, name, orientation, short_name, start_url (+1 more)

### Community 11 - "Antigravity Rules for INABA // SECOND BRAIN"
Cohesion: 0.40
Nodes (4): 1. Graphify-First Codebase Exploration & Token Conservation (MANDATORY), 2. Core Philosophy & Architectural Boundary, 3. Working Protocol & Local Verification (MANDATORY), Antigravity Rules for INABA // SECOND BRAIN

### Community 12 - "Vite Node TypeScript Config"
Cohesion: 0.25
Nodes (7): compilerOptions, allowSyntheticDefaultImports, composite, module, moduleResolution, skipLibCheck, include

### Community 13 - "Core Architecture & System Spec"
Cohesion: 0.40
Nodes (5): Core Module: Home & Today Priorities, Supabase PostgreSQL Database Architecture & RLS, Editorial Minimalism Design System, INABA System Rules & Specifications, Philosophy: Stoicism & Anti-Overhead Minimalism

### Community 14 - "package.json"
Cohesion: 0.22
Nodes (8): tailwind-merge@^2.5.5, vite-plugin-pwa@^2.0.0, name, private, type, version, tailwind-merge, vite-plugin-pwa

### Community 23 - "scripts"
Cohesion: 0.25
Nodes (8): scripts, build, dev, nosleep:agents, nosleep:off, nosleep:on, nosleep:status, preview

## Knowledge Gaps
- **9 isolated node(s):** `RFC-4122`, `Core Module: Home & Today Priorities`, `Supabase PostgreSQL Database Architecture & RLS`, `Editorial Minimalism Design System`, `Core Module: Focus (Tasks, Projects, Areas, Calendar)` (+4 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 134 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **12 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `react` connect `Navigation & Page Routing` to `useAuth`, `FocusPage.tsx`, `dependencies`, `package.json`?**
  _High betweenness centrality (0.057) - this node is a cross-community bridge._
- **What connects `RFC-4122`, `Core Module: Home & Today Priorities`, `Supabase PostgreSQL Database Architecture & RLS` to the rest of the system?**
  _9 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Database Schema & RLS` be split into smaller, more focused modules?**
  _Cohesion score 0.06836158192090395 - nodes in this community are weakly interconnected._
- **Why does `@tanstack/react-query` connect `useAuth` to `dependencies`, `package.json`?**
  _High betweenness centrality (0.029) - this node is a cross-community bridge._
- **Should `useAuth` be split into smaller, more focused modules?**
  _Cohesion score 0.11187122736418512 - nodes in this community are weakly interconnected._
- **Why does `@vitejs/plugin-react` connect `devDependencies` to `Node Platform & Build Tools`, `package.json`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **Should `FocusPage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.12807881773399016 - nodes in this community are weakly interconnected._