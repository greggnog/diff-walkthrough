/**
 * VS Code turns "[text](command:...)" in a notification into a link that can run commands. Messages can
 * contain file names and Git's output, which come from the repository, so links are taken apart.
 */
export const plainMessage = (message: string): string => message.replaceAll('](', '] (');
