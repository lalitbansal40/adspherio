import { configure } from '@testing-library/react';

// Pages are lazy-loaded; on a cold CI runner the first import of a page can take over 1 second.
configure({ asyncUtilTimeout: 5_000 });
