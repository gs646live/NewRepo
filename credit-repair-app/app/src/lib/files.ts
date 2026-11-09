// Opening, printing and sharing PDFs, and picking files to upload.

import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { fileUrl } from './api';

export type PdfAction = 'download' | 'print' | 'share';

export async function openPdf(rawUrl: string, action: PdfAction, filename = 'letter.pdf') {
  const url = fileUrl(rawUrl);
  if (Platform.OS === 'web') {
    if (action === 'share' && typeof navigator !== 'undefined' && 'share' in navigator) {
      try {
        await navigator.share({ title: filename, url });
        return;
      } catch {
        /* fall back to opening it */
      }
    }
    // The browser's PDF viewer has Download and Print buttons.
    window.open(url, '_blank', 'noopener');
    return;
  }
  if (action === 'download') {
    await WebBrowser.openBrowserAsync(url);
    return;
  }
  const dir = new Directory(Paths.cache, 'letters');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const file = await File.downloadFileAsync(url, new File(dir, filename), { idempotent: true });
  if (action === 'print') await Print.printAsync({ uri: file.uri });
  else await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: filename });
}

export async function openLink(url: string) {
  if (Platform.OS === 'web') window.open(url, '_blank', 'noopener');
  else await WebBrowser.openBrowserAsync(url);
}

export interface PickedFile {
  name: string;
  type: string;
  size: number | null;
  /** web: a File/Blob; native: a { uri, name, type } descriptor FormData understands */
  part: Blob | { uri: string; name: string; type: string };
}

export async function pickPdf(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
  if (result.canceled || !result.assets?.length) return null;
  const a = result.assets[0];
  const type = a.mimeType ?? 'application/pdf';
  const part = Platform.OS === 'web' && a.file ? a.file : { uri: a.uri, name: a.name, type };
  return { name: a.name, type, size: a.size ?? null, part };
}

export async function pickPhotos(source: 'camera' | 'library'): Promise<PickedFile[]> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return [];
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.85, allowsMultipleSelection: source === 'library', selectionLimit: 30 };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) return [];
  return result.assets.map((a, i) => {
    const type = a.mimeType ?? 'image/jpeg';
    const name = a.fileName ?? `page-${i + 1}.jpg`;
    return { name, type, size: a.fileSize ?? null, part: Platform.OS === 'web' && a.file ? a.file : { uri: a.uri, name, type } };
  });
}

export function appendFile(form: FormData, field: string, f: PickedFile) {
  if (Platform.OS === 'web') form.append(field, f.part as Blob, f.name);
  else form.append(field, f.part as unknown as Blob);
}
