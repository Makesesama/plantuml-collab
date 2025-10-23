{
  pkgs ? import <nixpkgs> { },
}:

pkgs.mkShell {
  buildInputs = with pkgs; [
    beam28Packages.elixir
    nodejs
    tailwindcss_4
    esbuild
  ];
}
