import os from 'node:os';

function scoreInterface(name: string, address: string): number {
  const lower = name.toLowerCase();
  if (/vethernet|wsl|hyper-v|virtualbox|vmware|docker|tailscale|loopback|tun|tap/.test(lower)) {
    return 10;
  }
  if (address.startsWith('192.168.56.') || address.endsWith('.1')) {
    return 20;
  }
  if (/wi-?fi|wlan|ethernet/.test(lower)) {
    return address.startsWith('192.168.') ? 100 : 90;
  }
  if (address.startsWith('192.168.')) {
    return 80;
  }
  if (address.startsWith('10.')) {
    return 70;
  }
  return 40;
}

export function getLanUrls(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const scored: Array<{ url: string; score: number }> = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        if (addr.address.startsWith('169.254.')) continue;
        scored.push({
          url: `http://${addr.address}:${port}`,
          score: scoreInterface(name, addr.address),
        });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return Array.from(new Set(scored.map((item) => item.url)));
}
