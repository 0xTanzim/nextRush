# @nextrush/shared

Portable, tree-shakeable runtime helpers extracted from `@nextrush/types`.

Import the domain subpath you need:

```ts
import { hasCtlChar } from '@nextrush/shared/text';
import { compose } from '@nextrush/shared/executor';
import { toError } from '@nextrush/shared/error';
import { isThenable } from '@nextrush/shared/thenable';
```

`@nextrush/types` remains types + pure data tokens only.
