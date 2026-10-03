import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

const bucket = process.env.S3_BUCKET
const s3 = bucket ? new S3Client({ region: process.env.AWS_REGION ?? 'ap-south-1' }) : null
const localRoot = path.resolve(process.cwd(), '.data', 'objects')

export async function putPrivate(data: Buffer, group: 'imports' | 'attachments'): Promise<string> {
  const key = `${group}/${randomUUID()}`
  if (bucket && s3) await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ServerSideEncryption: 'AES256' }))
  else {
    await mkdir(path.dirname(path.join(localRoot, key)), { recursive: true })
    await writeFile(path.join(localRoot, key), data, { flag: 'wx' })
  }
  return key
}

export async function getPrivate(key: string): Promise<Buffer> {
  if (!/^(imports|attachments)\/[0-9a-f-]{36}$/.test(key)) throw new Error('Invalid private file key.')
  if (bucket && s3) {
    const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    if (!result.Body) throw new Error('Private file is missing.')
    return Buffer.from(await result.Body.transformToByteArray())
  }
  return readFile(path.join(localRoot, key))
}
