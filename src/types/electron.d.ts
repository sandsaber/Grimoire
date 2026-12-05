// Electron is supplied by the Obsidian desktop renderer.
declare module 'electron' {
  export const webUtils: { getPathForFile(file: File): string } | undefined;
  export const remote: {
    dialog: {
      showOpenDialog(options: { properties: string[]; title: string }): Promise<{
        canceled: boolean;
        filePaths: string[];
      }>;
    };
  } | undefined;
}
