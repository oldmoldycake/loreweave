"""Copy media from another S3 store into the one this app is configured for.

    python -m scripts.copy_media --from-endpoint http://old-minio:9000

The destination is the app's own S3_* settings; the source's credentials and
bucket default to the same values, because replacing a storage server normally
keeps them. Nothing is deleted from the source. Objects the destination
already has at the same size are skipped, so an interrupted copy can simply be
run again.
"""

import argparse
import sys

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from app.core.config import get_settings


def s3_client(endpoint: str, access_key: str, secret_key: str, region: str):
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name=region,
        config=Config(s3={"addressing_style": "path"}),
    )


def sizes_by_key(client, bucket: str) -> dict[str, int]:
    pages = client.get_paginator("list_objects_v2").paginate(Bucket=bucket)
    return {obj["Key"]: obj["Size"] for page in pages for obj in page.get("Contents", [])}


def copy_bucket(source, source_bucket: str, dest, dest_bucket: str) -> tuple[int, int]:
    """(copied, already there)."""
    wanted = sizes_by_key(source, source_bucket)
    present = sizes_by_key(dest, dest_bucket)
    missing = [key for key, size in wanted.items() if present.get(key) != size]
    for key in missing:
        # Whole objects in memory: uploads are capped at MAP_MAX_BYTES.
        obj = source.get_object(Bucket=source_bucket, Key=key)
        dest.put_object(
            Bucket=dest_bucket,
            Key=key,
            Body=obj["Body"].read(),
            ContentType=obj.get("ContentType", "application/octet-stream"),
        )
    return len(missing), len(wanted) - len(missing)


def main() -> None:
    settings = get_settings()
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--from-endpoint", required=True)
    parser.add_argument("--from-bucket", default=settings.s3_bucket)
    parser.add_argument("--from-access-key", default=settings.s3_access_key)
    parser.add_argument("--from-secret-key", default=settings.s3_secret_key)
    args = parser.parse_args()

    source = s3_client(
        args.from_endpoint, args.from_access_key, args.from_secret_key, settings.s3_region
    )
    dest = s3_client(
        settings.s3_endpoint_url,
        settings.s3_access_key,
        settings.s3_secret_key,
        settings.s3_region,
    )
    try:
        copied, present = copy_bucket(source, args.from_bucket, dest, settings.s3_bucket)
    except (BotoCoreError, ClientError) as exc:
        sys.exit(f"Copy stopped: {exc}\nNothing was deleted; fix the problem and run it again.")
    print(f"Copied {copied} objects; {present} were already there.")


if __name__ == "__main__":
    main()
