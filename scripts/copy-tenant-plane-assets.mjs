import { cpSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Copies the folded tenant-plane runtime assets (the environment seed and the template directories read through
 * `import.meta.url` by `seed/bundle.ts`, `seed/compile.ts` and `template-catalog.ts`) from the source tree into `dist`,
 * where `tsc` does not carry non-TypeScript files. Run after the build so the compiled code finds its assets beside it
 * (`dist/tenant-plane/assets/...`), the same layout the sources resolve at `src/tenant-plane/assets/...`.
 */
class TenantPlaneAssets
{
    static Source = 'src/tenant-plane/assets'
    static Destination = 'dist/tenant-plane/assets'

    static Copy()
    {
        const root = join(dirname(fileURLToPath(import.meta.url)), '..')
        cpSync(join(root, TenantPlaneAssets.Source), join(root, TenantPlaneAssets.Destination), { recursive: true })
    }
}

TenantPlaneAssets.Copy()
