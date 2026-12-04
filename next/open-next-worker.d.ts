declare module "open-next-worker" {
  type Bindings = { ASSETS: Fetcher };
  const worker: {
    fetch: (request: Request, env: Bindings, ctx?: ExecutionContext) => Promise<Response>;
  };
  export default worker;
}
