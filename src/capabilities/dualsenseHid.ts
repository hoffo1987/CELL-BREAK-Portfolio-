import { detectCapabilities } from './detectCapabilities';

export type DualSenseStatus = 'off' | 'linked' | 'bluetooth' | 'failed';

const SONY = 0x054c;
/** DualSense e DualSense Edge. */
const PRODUCTS = [0x0ce6, 0x0df2];
const REPORT_USB = 0x02;
/** Presente solo quando il pad è collegato via Bluetooth. */
const REPORT_BLUETOOTH = 0x31;

let device: HIDDevice | null = null;
let onStatus: ((status: DualSenseStatus) => void) | null = null;

/** Report USB 0x02, 47 byte dopo l'identificativo (stesso schema del driver hid-playstation di Linux). */
function lightReport(rgb: readonly [number, number, number], isFirst: boolean): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(47);
  // Dichiara di voler toccare solo la barra LED: vibrazione e grilletti restano al sistema.
  data[1] = 0x04;
  if (isFirst) {
    // Spegne l'animazione blu di accensione, che altrimenti copre il colore.
    data[38] = 0x02;
    data[41] = 0x02;
  }
  data.set(rgb, 44);
  return data;
}

async function send(hex: string, isFirst = false): Promise<void> {
  if (!device?.opened) return;
  const value = Number.parseInt(hex.slice(1), 16);
  await device.sendReport(REPORT_USB, lightReport([(value >> 16) & 255, (value >> 8) & 255, value & 255], isFirst));
}

const onDisconnect = (event: HIDConnectionEvent): void => {
  if (event.device !== device) return;
  device = null;
  onStatus?.('off');
};

/** Barra LED del DualSense in tinta con il progetto. Solo su richiesta, solo via USB. */
export const dualsenseHid = {
  get isSupported(): boolean {
    return detectCapabilities().webHid;
  },

  /** Va chiamato da un clic: il browser mostra la propria finestra di scelta. */
  async link(hex: string, statusListener: (status: DualSenseStatus) => void): Promise<DualSenseStatus> {
    const { hid } = navigator;
    if (!hid) return 'off';
    onStatus = statusListener;
    try {
      const picked = await hid.requestDevice({ filters: PRODUCTS.map((productId) => ({ vendorId: SONY, productId })) });
      const candidate = picked[0];
      if (!candidate) return device ? 'linked' : 'off';
      const isBluetooth = candidate.collections.some((collection) =>
        collection.outputReports?.some((report) => report.reportId === REPORT_BLUETOOTH),
      );
      // Via Bluetooth servirebbe un formato diverso con checksum: ci si ferma qui, senza insistere.
      if (isBluetooth) return 'bluetooth';
      if (!candidate.opened) await candidate.open();
      device = candidate;
      hid.addEventListener('disconnect', onDisconnect);
      await send(hex, true);
      await send(hex);
      return 'linked';
    } catch (error) {
      console.warn('[cell-break] DualSense non raggiungibile', error);
      device = null;
      return 'failed';
    }
  },

  setColor(hex: string): void {
    void send(hex).catch(() => undefined);
  },

  async unlink(): Promise<void> {
    navigator.hid?.removeEventListener('disconnect', onDisconnect);
    const current = device;
    device = null;
    await current?.close().catch(() => undefined);
  },
};
