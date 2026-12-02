#!/bin/sh
# Install the optional OrdStat reference into a local library on arm64 macOS.
set -eu

if [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; then
    printf '%s\n' 'This bootstrap uses macOS arm64 binaries. See validation/README.md for other platforms.' >&2
    exit 1
fi
Rscript --vanilla -e 'quit(status = as.integer(!startsWith(as.character(getRversion()), "4.5.")))' ||
    { printf '%s\n' 'Use an arm64 R 4.5 release with these reference binaries.' >&2; exit 1; }

project=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
workspace="$project/.ordstat"
export R_LIBS_USER="$workspace/library"
export TMPDIR="$workspace/tmp"
mkdir -p "$R_LIBS_USER" "$TMPDIR" "$workspace/downloads"

cran='https://cran.r-project.org/bin/macosx/big-sur-arm64/contrib/4.5'
set -- Rcpp_1.1.2.tgz RcppParallel_6.2.1.tgz RcppThread_2.4.0.tgz
for archive do
    curl -fsSL "$cran/$archive" -o "$workspace/downloads/$archive"
done
(cd "$workspace/downloads" &&
    shasum -a 256 -c - <<'CHECKSUMS'
d762da8219d2b23d783753b322fb34000cb20b88b396d052865beb96a99d8201  Rcpp_1.1.2.tgz
6a83e9edc569170b3c9e63c70b7158f4c0a6337a0feab4f2609c953681c9b62a  RcppParallel_6.2.1.tgz
11017a9df820c111af8ecd4c6e665e22e7fb3d8b5bf17674b6ccc6f6190ce4e5  RcppThread_2.4.0.tgz
CHECKSUMS
)
Rscript --vanilla -e \
    'install.packages(commandArgs(TRUE), lib = Sys.getenv("R_LIBS_USER"), repos = NULL, type = .Platform$pkgType)' \
    "$workspace/downloads/$1" "$workspace/downloads/$2" "$workspace/downloads/$3"

revision=c1dc42db765b50906ce20e5584542f4efbf20306
source="$workspace/downloads/OrdStat.tar.gz"
curl -fsSL "https://codeload.github.com/jvschroeder/OrdStat/tar.gz/$revision" -o "$source"
(cd "$workspace/downloads" &&
    printf '%s  %s\n' 541fed0ec6ceb11cb261b787345e9d4a4aaeee7e49a3ece18bd6ffda93dae786 OrdStat.tar.gz |
    shasum -a 256 -c -)

# Modern TBB no longer supplies this declaration as a transitive include.
export R_MAKEVARS_USER="$workspace/Makevars"
printf '%s\n' 'CXX11FLAGS += -include tbb/enumerable_thread_specific.h' > "$R_MAKEVARS_USER"
export MAKEFLAGS=-j1
R CMD INSTALL --library="$R_LIBS_USER" "$source"
Rscript --vanilla -e 'cat("OrdStat ", as.character(packageVersion("OrdStat")), " installed locally.\n", sep = "")'
