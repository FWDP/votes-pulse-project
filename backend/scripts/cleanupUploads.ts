import { close } from '../src/db'
import { cleanupObjectUploads } from '../src/services/objectStorage.service'
try { console.log({removed:await cleanupObjectUploads()}) }
catch { console.error('Upload cleanup failed. Check storage and database configuration.'); process.exitCode=1 }
finally { await close() }
