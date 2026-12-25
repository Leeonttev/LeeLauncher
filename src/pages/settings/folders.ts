export const FOLDERS = ["data", "instances", "java", "logs"] as const;
export type Folder = (typeof FOLDERS)[number];
