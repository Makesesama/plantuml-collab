{
  pkgs ? import <nixpkgs> { },
}:

pkgs.mkShell {
  buildInputs = with pkgs; [
    beam28Packages.elixir
    plantuml
    nodejs
    tailwindcss_4
    esbuild
  ];
}
