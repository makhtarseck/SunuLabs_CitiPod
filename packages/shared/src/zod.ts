import { z } from 'zod';

// À la création d'un schéma, Zod teste `eval` pour accélérer ses validations. La politique CSP
// des frontends l'interdit : ce réglage doit donc précéder la déclaration de tout schéma.
z.config({ jitless: true });

export { z };
