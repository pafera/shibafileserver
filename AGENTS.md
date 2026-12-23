## shiba

This project is written in shiba. Run `shibac primer` before writing any
shiba source: it prints the rules that differ from Rust, the Rust spellings
the compiler accepts, and the std surface. Then check with
`shibac check --json`, apply every certain fix with `shibac fix`, and read
`shibac explain <CODE>` for a code that remains.
