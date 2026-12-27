import Share, { Social } from "react-native-share";
import { nativeApi } from "../../modules/tenisshore-native";
import { displayCode, type CatalogSharePhoto } from "../domain/catalog";
import { photoUri } from "./files";

export async function prepareShare(photos: CatalogSharePhoto[]): Promise<string[]> {
  const uris: string[] = [];
  for (const { product: p, path } of photos) {
    if (p.priceCents === null || !p.photoPath || !p.brand)
      throw new Error("Completa la ficha antes de compartir.");
    uris.push(
      await nativeApi().renderCard(
        photoUri(path)!,
        p.brand,
        displayCode(p),
        (p.priceCents / 100).toFixed(2),
        p.availableSizes.join(" · ") + (p.sizeUnit === "cm" ? " cm" : ""),
      ),
    );
  }
  return uris;
}

export async function openWhatsApp(uris: string[]): Promise<void> {
  const regular = await Share.isPackageInstalled("com.whatsapp");
  const business = regular.isInstalled
    ? false
    : (await Share.isPackageInstalled("com.whatsapp.w4b")).isInstalled;
  try {
    if (regular.isInstalled || business) {
      await Share.shareSingle({
        social: regular.isInstalled ? Social.Whatsapp : Social.Whatsappbusiness,
        ...(uris.length === 1 ? { url: uris[0] } : { urls: uris }),
        type: "image/jpeg",
      });
    } else {
      await Share.open({
        ...(uris.length === 1 ? { url: uris[0] } : { urls: uris }),
        type: "image/jpeg",
        title: "Compartir productos",
        failOnCancel: false,
      });
    }
  } catch (error) {
    if (
      error instanceof Error &&
      /cancel|dismiss|not share/i.test(error.message)
    )
      return;
    throw error;
  }
}

export async function shareProductPhotos(uris: string[]): Promise<void> {
  if (!uris.length) return;
  await Share.open({
    ...(uris.length === 1 ? { url: uris[0] } : { urls: uris }),
    type: "image/jpeg",
    title: "Compartir fotos del producto",
    failOnCancel: false,
  });
}


export async function shareInvoiceText(message: string): Promise<void> {
  const regular = (await Share.isPackageInstalled("com.whatsapp")).isInstalled;
  const business = !regular && (await Share.isPackageInstalled("com.whatsapp.w4b")).isInstalled;
  try {
    if (regular || business) {
      await Share.shareSingle({
        social: regular ? Social.Whatsapp : Social.Whatsappbusiness,
        message,
        type: "text/plain",
      });
    } else {
      await Share.open({ message, type: "text/plain", failOnCancel: false });
    }
  } catch (error) {
    if (error instanceof Error && /cancel|dismiss/i.test(error.message)) return;
    throw error;
  }
}
