// What test/roads.test.ts hands to each file here, under the names Jest has for them
declare const test: (name: string, run: () => void | Promise<void>) => void;
declare const it: typeof test;
declare const describe: (name: string, run: () => void) => void;
declare const expect: (got: unknown) => any;
