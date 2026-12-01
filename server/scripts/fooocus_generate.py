"""
Bridge script: generates an image via Fooocus Gradio API.
Called from Node.js via child_process.spawn.

Usage: python fooocus_generate.py <fooocus_url> <prompt> [output_path]
Outputs the generated image file path to stdout.
"""
import sys
import os
import json
import time

os.environ["PYTHONIOENCODING"] = "utf-8"
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

from gradio_client import Client


def generate(fooocus_url: str, prompt: str, output_dir: str = None):
    client = Client(fooocus_url)

    # 152 params matching Fooocus 2.5.0 fn_index=67 (get_task handler)
    # The gradio_client adds state internally as param 0, so we pass 152.
    result = client.predict(
        # --- Basic ---
        False,                                      # Generate Image Grid for Each Batch
        prompt,                                     # Prompt
        "",                                         # Negative Prompt
        ["Fooocus V2"],                             # Selected Styles
        "Speed",                                    # Performance
        "1024\u00d71024",                           # Aspect Ratios
        1,                                          # Image Number
        "png",                                      # Output Format
        "-1",                                       # Seed
        False,                                      # Read wildcards in order
        2.0,                                        # Image Sharpness
        4.0,                                        # Guidance Scale
        "juggernautXL_ragnarokBy.safetensors",      # Base Model
        "None",                                     # Refiner
        0.5,                                        # Refiner Switch At
        # --- LoRAs (5 × 3) ---
        True, "None", 1.0,
        False, "None", 1.0,
        False, "None", 1.0,
        False, "None", 1.0,
        False, "None", 1.0,
        # --- Input Image ---
        False,                                      # Input Image checkbox
        "",                                         # parameter_212
        "Disabled",                                 # Upscale or Variation
        None,                                       # Image
        [],                                         # Outpaint Direction
        None,                                       # Image (inpaint)
        "",                                         # Inpaint Additional Prompt
        None,                                       # Mask Upload
        # --- Flags ---
        False,                                      # Disable Preview
        False,                                      # Disable Intermediate Results
        False,                                      # Disable seed increment
        False,                                      # Black Out NSFW
        # --- Advanced ---
        1.5,                                        # Positive ADM Guidance Scaler
        0.8,                                        # Negative ADM Guidance Scaler
        0.3,                                        # ADM Guidance End At Step
        7.0,                                        # CFG Mimicking from TSNR
        2,                                          # CLIP Skip
        "dpmpp_2m_sde_gpu",                         # Sampler
        "karras",                                   # Scheduler
        "Default (model)",                          # VAE
        -1,                                         # Forced Overwrite Sampling Step
        -1,                                         # Forced Overwrite Refiner Switch Step
        -1,                                         # Forced Overwrite Width
        -1,                                         # Forced Overwrite Height
        -1,                                         # Forced Overwrite Vary Strength
        -1,                                         # Forced Overwrite Upscale Strength
        False,                                      # Mixing Image Prompt and Vary/Upscale
        False,                                      # Mixing Image Prompt and Inpaint
        False,                                      # Debug Preprocessors
        False,                                      # Skip Preprocessors
        64,                                         # Canny Low Threshold
        128,                                        # Canny High Threshold
        "joint",                                    # Refiner swap method
        0.25,                                       # Softness of ControlNet
        False,                                      # FreeU Enabled
        1.01,                                       # B1
        1.02,                                       # B2
        0.99,                                       # S1
        0.95,                                       # S2
        False,                                      # Debug Inpaint Preprocessing
        False,                                      # Disable initial latent in inpaint
        "None",                                     # Inpaint Engine
        1.0,                                        # Inpaint Denoising Strength
        0.618,                                      # Inpaint Respective Field
        False,                                      # Enable Advanced Masking
        False,                                      # Invert Mask
        0,                                          # Mask Erode or Dilate
        False,                                      # Save only final enhanced image
        True,                                       # Save Metadata to Images
        "fooocus",                                  # Metadata Scheme
        # --- ControlNet images (4 × 4) ---
        None, 0.5, 1.0, "ImagePrompt",
        None, 0.5, 1.0, "ImagePrompt",
        None, 0.5, 1.0, "ImagePrompt",
        None, 0.5, 1.0, "ImagePrompt",
        # --- Enhance ---
        False,                                      # Debug GroundingDINO
        0,                                          # GroundingDINO Box Erode or Dilate
        False,                                      # Debug Enhance Masks
        None,                                       # Use with Enhance image
        False,                                      # Enhance checkbox
        "Disabled",                                 # Enhance Upscale or Variation
        "Before First Enhancement",                 # Order of Processing
        "Original Prompts",                         # Prompt type
        # --- 3 Enhance tabs × 16 params ---
        False, "", "", "", "u2net", "full", "vit_b", 0.25, 0.3, 0, False, "None", 0.0, 0.0, 0, False,
        False, "", "", "", "u2net", "full", "vit_b", 0.25, 0.3, 0, False, "None", 0.0, 0.0, 0, False,
        False, "", "", "", "u2net", "full", "vit_b", 0.25, 0.3, 0, False, "None", 0.0, 0.0, 0, False,
        fn_index=67
    )

    # Result from fn_index=67 is typically None (async).
    # The actual images are saved by Fooocus to its output dir.
    # But the gradio_client handles the WebSocket internally and waits for completion.
    # The result should contain file paths.
    print(json.dumps({"success": True, "result": str(result)[:1000]}))


if __name__ == "__main__":
    url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:7865/"
    prompt = sys.argv[2] if len(sys.argv) > 2 else "A red moon over snowy mountains"

    try:
        generate(url, prompt)
    except Exception as e:
        print(json.dumps({"success": False, "error": str(e)[:500]}))
        sys.exit(1)
