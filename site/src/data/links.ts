export const repo = "https://github.com/mahmoud0alabsi/masna";
// The release workflow gives the files these fixed names, so a link always gets the newest version.
const newest = `${repo}/releases/latest/download`;
export const downloads = {
  mac: `${newest}/Masna-mac-arm64.dmg`,
  linux: `${newest}/Masna-linux-x64.deb`,
  linuxArm: `${newest}/Masna-linux-arm64.deb`,
  windows: `${newest}/Masna-windows-x64.exe`,
};
