export interface TokenData {
  access_token: string;
  refresh_token: string;
  scope: string;
  token_type: string;
  expiry_date: number;
}

export interface GmailMessageHeader {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  // An unsent draft is otherwise indistinguishable from a sent message here: its
  // Date header is the last-edit time and it interleaves into threads like real mail.
  isDraft: boolean;
}

export interface GmailAttachment {
  filename: string;
  attachmentId: string;
  mimeType: string;
}

export interface GmailMessageFull {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: string;
  body: string;
  attachments: GmailAttachment[];
  isDraft: boolean;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  webViewLink: string;
  size: string;
}
