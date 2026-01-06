declare module "marked" {
  export const marked: {
    setOptions: (opts: any) => void;
    parse: (markdown: string) => string | Promise<string>;
  };
}

declare module "dompurify" {
  const DOMPurify: {
    sanitize: (dirty: string) => string;
  };
  export default DOMPurify;
}


