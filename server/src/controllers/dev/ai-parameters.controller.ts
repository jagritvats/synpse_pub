import { Request, Response, Router } from "express";
import { aiService } from "../../services/ai.service";
import { AIParameters, LLMProvider } from "../../services/model.service";


/**
 * Controller for managing AI model parameters
 */
class AIParametersController {
  /**
   * Get AI parameters for the authenticated user
   */
  async getParameters(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;

      if (!userId) {
        res.status(401).json({ error: "User not authenticated" });
        return;
      }

      const parameters = aiService.getParameters(userId);

      res.status(200).json({
        success: true,
        data: parameters,
      });
    } catch (error) {
      console.error("Error getting AI parameters:", error);
      res.status(500).json({
        success: false,
        error: "Failed to get AI parameters",
      });
    }
  }

  /**
   * Update AI parameters for the authenticated user
   */
  async setParameters(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;

      if (!userId) {
        res.status(401).json({ error: "User not authenticated" });
        return;
      }

      const parameters: Partial<AIParameters> = req.body;

      // Validate parameters
      if (
        parameters.temperature !== undefined &&
        (parameters.temperature < 0 || parameters.temperature > 2)
      ) {
        res.status(400).json({
          success: false,
          error: "Temperature must be between 0 and 2",
        });
        return;
      }

      if (
        parameters.max_tokens !== undefined &&
        (parameters.max_tokens < 1 || parameters.max_tokens > 8192)
      ) {
        res.status(400).json({
          success: false,
          error: "Max tokens must be between 1 and 8192",
        });
        return;
      }

      if (
        parameters.top_p !== undefined &&
        (parameters.top_p < 0 || parameters.top_p > 1)
      ) {
        res.status(400).json({
          success: false,
          error: "Top P must be between 0 and 1",
        });
        return;
      }

      // Update parameters
      const updatedParameters = aiService.setParameters(userId, parameters);

      res.status(200).json({
        success: true,
        data: updatedParameters,
      });
    } catch (error) {
      console.error("Error setting AI parameters:", error);
      res.status(500).json({
        success: false,
        error: "Failed to set AI parameters",
      });
    }
  }

  /**
   * Get available AI models
   */
  async getAvailableModels(req: Request, res: Response): Promise<void> {
    try {
      // Define available models per provider
      const availableModels = {
        [LLMProvider.OLLAMA]: [
          {
            id: "llama3",
            name: "Llama 3 (Default)",
            description: "Meta's Llama 3 model",
          },
          {
            id: "mistral",
            name: "Mistral",
            description: "Mistral 7B open model",
          },
          {
            id: "codellama",
            name: "Code Llama",
            description: "Optimized for coding tasks",
          },
          {
            id: "llama3:8b",
            name: "Llama 3 (8B)",
            description: "Smaller and faster Llama 3 model",
          },
        ],
        [LLMProvider.GOOGLE]: [
          {
            id: "gemini-pro",
            name: "Gemini Pro",
            description: "Google's Gemini Pro model",
          },
        ],
        [LLMProvider.OPENAI]: [
          {
            id: "gpt-3.5-turbo",
            name: "GPT-3.5 Turbo",
            description: "OpenAI's GPT-3.5 model",
          },
          { id: "gpt-4", name: "GPT-4", description: "OpenAI's GPT-4 model" },
        ],
        [LLMProvider.XAI]: [
          {
            id: "grok-4-1-fast-reasoning",
            name: "Grok 4.1 Fast (Reasoning)",
            description: "xAI's fast reasoning model",
          },
          {
            id: "grok-4-1-fast-non-reasoning",
            name: "Grok 4.1 Fast (Non-Reasoning)",
            description: "xAI's fast non-reasoning model",
          },
          {
            id: "grok-4.20-0309-reasoning",
            name: "Grok 4.20 Reasoning",
            description: "xAI's flagship reasoning model ($2/$6 per M tokens)",
          },
          {
            id: "grok-4.20-0309-non-reasoning",
            name: "Grok 4.20 Non-Reasoning",
            description: "xAI's flagship non-reasoning model",
          },
        ],
      };

      // Check for actually available Ollama models if possible
      try {
        // Get default config to find Ollama endpoint
        const defaultConfig = aiService.getParameters("default");

        if (
          defaultConfig.provider === LLMProvider.OLLAMA &&
          defaultConfig.endpointUrl
        ) {
          const response = await fetch(`${defaultConfig.endpointUrl}/api/tags`);

          if (response.ok) {
            const data = await response.json();

            // Replace Ollama models with actual available models
            if (data.models && Array.isArray(data.models)) {
              availableModels[LLMProvider.OLLAMA] = data.models.map(
                (model: any) => ({
                  id: model.name,
                  name: model.name,
                  description: `${model.details?.family || "AI"} model, ${Math.round(model.size / (1024 * 1024))}MB`,
                })
              );
            }
          }
        }
      } catch (ollamaError) {
        console.warn("Could not fetch Ollama models:", ollamaError);
        // Continue with predefined models
      }

      res.status(200).json({
        success: true,
        data: {
          providers: Object.values(LLMProvider),
          models: availableModels,
        },
      });
    } catch (error) {
      console.error("Error getting available models:", error);
      res.status(500).json({
        success: false,
        error: "Failed to get available models",
      });
    }
  }
}

// Create a singleton instance
const controller = new AIParametersController();

// Create and configure the router
const router = Router();

// Define routes
router.get("/", controller.getParameters.bind(controller));
router.post("/", controller.setParameters.bind(controller));
router.get("/models", controller.getAvailableModels.bind(controller));

// Export the router as default
export default router;
