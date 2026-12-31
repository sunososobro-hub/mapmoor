declare const worker: {fetch(req: Request, env: {BUCKET: unknown}): Promise<Response>};
export default worker;
