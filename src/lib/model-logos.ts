/**
 * Model logo mapping utility - simplified version
 * Maps model IDs/names to their corresponding logo images using regex patterns
 */

import type { Model } from '@/types'

import aionlabsAvatar from '@/assets/avatars/models/aionlabs.png'
import arceeAvatar from '@/assets/avatars/models/arcee.png'
import awsAvatar from '@/assets/avatars/models/aws.png'
import baaiAvatar from '@/assets/avatars/models/baai.png'
import baichuanAvatar from '@/assets/avatars/models/baichuan.png'
import claudeAvatar from '@/assets/avatars/models/claude.png'
import codegeexAvatar from '@/assets/avatars/models/codegeex.png'
import cohereAvatar from '@/assets/avatars/models/cohere.png'
import copilotAvatar from '@/assets/avatars/models/copilot.png'
import dbrxAvatar from '@/assets/avatars/models/dbrx.png'
import deepseekAvatar from '@/assets/avatars/models/deepseek.png'
import dolphinAvatar from '@/assets/avatars/models/dolphin.png'
import doubaoAvatar from '@/assets/avatars/models/doubao.png'
import fluxAvatar from '@/assets/avatars/models/flux.png'
import geminiAvatar from '@/assets/avatars/models/gemini.png'
import gemmaAvatar from '@/assets/avatars/models/gemma.png'
import glmAvatar from '@/assets/avatars/models/glm.png'
import googleAvatar from '@/assets/avatars/models/google.png'
import gptAvatar from '@/assets/avatars/models/gpt.png'
import grokAvatar from '@/assets/avatars/models/grok.png'
import groqAvatar from '@/assets/avatars/models/groq.png'
import hailuoAvatar from '@/assets/avatars/models/hailuo.png'
import hunyuanAvatar from '@/assets/avatars/models/hunyuan.png'
import ibmAvatar from '@/assets/avatars/models/ibm.png'
import ideogramAvatar from '@/assets/avatars/models/ideogram.png'
import inceptionAvatar from '@/assets/avatars/models/inception.png'
import internlmAvatar from '@/assets/avatars/models/internlm.png'
import jambaAvatar from '@/assets/avatars/models/jamba.png'
import kimiAvatar from '@/assets/avatars/models/kimi.png'
import klingAvatar from '@/assets/avatars/models/kling.png'
import lingAvatar from '@/assets/avatars/models/ling.png'
import liquidAvatar from '@/assets/avatars/models/liquid.png'
import llamaAvatar from '@/assets/avatars/models/llama.png'
import longcatAvatar from '@/assets/avatars/models/longcat.png'
import microsoftAvatar from '@/assets/avatars/models/microsoft.png'
import midjourneyAvatar from '@/assets/avatars/models/midjourney.png'
import mimoAvatar from '@/assets/avatars/models/mimo.png'
import minimaxAvatar from '@/assets/avatars/models/minimax.png'
import mistralAvatar from '@/assets/avatars/models/mistral.png'
import morphAvatar from '@/assets/avatars/models/morph.png'
import museAvatar from '@/assets/avatars/models/muse.png'
import nousAvatar from '@/assets/avatars/models/nous.png'
import novaAvatar from '@/assets/avatars/models/nova.png'
import nvidiaAvatar from '@/assets/avatars/models/nvidia.png'
import perplexityAvatar from '@/assets/avatars/models/perplexity.png'
import poolsideAvatar from '@/assets/avatars/models/poolside.png'
import qwenAvatar from '@/assets/avatars/models/qwen.png'
import recraftAvatar from '@/assets/avatars/models/recraft.png'
import rekaAvatar from '@/assets/avatars/models/reka.png'
import rwkvAvatar from '@/assets/avatars/models/rwkv.png'
import sakanaAvatar from '@/assets/avatars/models/sakana.png'
import sparkAvatar from '@/assets/avatars/models/spark.png'
import stabilityAvatar from '@/assets/avatars/models/stability.png'
import stepfunAvatar from '@/assets/avatars/models/stepfun.png'
import thinkingmachinesAvatar from '@/assets/avatars/models/thinkingmachines.png'
import upstageAvatar from '@/assets/avatars/models/upstage.png'
import voyageAvatar from '@/assets/avatars/models/voyage.png'
import wenxinAvatar from '@/assets/avatars/models/wenxin.png'
import yiAvatar from '@/assets/avatars/models/yi.png'
import { logger } from '@/lib/logger'

type LogoMap = Record<string, string>

/**
 * Get model logo URL by model ID or name using regex matching
 * Returns undefined if no match is found
 */
export function getModelLogoById(modelId: string): string | undefined {
  if (!modelId) {
    return undefined
  }

  // Define logo mapping with regex patterns (case-insensitive)
  // Key is a regex pattern, value is the logo path
  const logoMap: LogoMap = {
    // OpenAI
    '((^|[/:\\s-])o[1-9]\\b|gpt|text-moderation|text-embedding-(3|ada)|dall-e|whisper|(^|/)tts-1|(^|[/-])codex|(^|/)sora-)':
      gptAvatar,
    // Anthropic
    '(claude|anthropic)': claudeAvatar,
    // Google
    '(gemini|nano-banana|(^|[/-])palm-?2|chat-bison|text-bison|bison-)': geminiAvatar,
    '(^|[/.])(veo|imagen|lyria)($|[-0-9.])|(^|/)deep-research': googleAvatar,
    gemma: gemmaAvatar,
    // Families built on other bases, ahead of those bases
    '(nemotron|nemoretriever|(^|/)nv-embed)': nvidiaAvatar,
    deepseek: deepseekAvatar,
    '(hermes|nousresearch)': nousAvatar,
    dolphin: dolphinAvatar,
    // Meta
    llama: llamaAvatar,
    // Meta's Muse family; ahead of iFlytek's Spark
    '(^|[/:\\s])muse[-\\s]': museAvatar,
    // Alibaba (Qwen, Tongyi, Wan)
    '(qwen|qwq|qvq|tongyi|(^|/)wan(x|[-0-9.]))': qwenAvatar,
    // Zhipu / Z.ai; ahead of Mistral, which also hosts GLM
    '(glm|chatglm|cogview|zhipu)': glmAvatar,
    '(mixtral|mistral|codestral|ministral|magistral|devstral|pixtral|voxtral)': mistralAvatar,
    '(moonshot|kimi)': kimiAvatar,
    // ByteDance (Doubao, Seed, Dola)
    '(doubao|seedream|seedance|(^|/)(seed|dola)-|ep-202)': doubaoAvatar,
    '(ernie|wenxin|tao-)': wenxinAvatar,
    '(hunyuan|\\bhy([0-9]|-mt))': hunyuanAvatar,
    '(sparkdesk|generalv|(^|[/\\s])spark)': sparkAvatar,
    '(^|[/\\s])yi-': yiAvatar,
    '(cohere|command-r|command-a|(^|[/-])aya-)': cohereAvatar,
    '(step-|stepaudio)': stepfunAvatar,
    '(minimax|abab)': minimaxAvatar,
    '(stable-|sdxl|sd3|sd2)': stabilityAvatar,
    grok: grokAvatar,
    '(phi-|wizardlm|microsoft|(^|/)mai-)': microsoftAvatar,
    baichuan: baichuanAvatar,
    '(copilot|^(creative|balanced|precise)$)': copilotAvatar,
    '(sonar|perplexity)': perplexityAvatar,
    'groq/': groqAvatar,
    mimo: mimoAvatar,
    jamba: jambaAvatar,
    '(internlm|internvl)': internlmAvatar,
    flux: fluxAvatar,
    dbrx: dbrxAvatar,
    hailuo: hailuoAvatar,
    '(midjourney|mj-)': midjourneyAvatar,
    codegeex: codegeexAvatar,
    rwkv: rwkvAvatar,
    '(solar|upstage)': upstageAvatar,
    'voyage-': voyageAvatar,
    '(^|[/.])nova-': novaAvatar,
    'titan-(embed|text|image)': awsAvatar,
    '((^|/)(ling|ring)-|inclusionai)': lingAvatar,
    longcat: longcatAvatar,
    '(^|/)kling': klingAvatar,
    '(^|/)mercury-': inceptionAvatar,
    '((^|/)granite-|ibm-granite)': ibmAvatar,
    '((^|/)lfm-?[0-9]|liquidai)': liquidAvatar,
    recraft: recraftAvatar,
    ideogram: ideogramAvatar,
    '((^|/)fugu-|sakana)': sakanaAvatar,
    '((^|/)laguna-|poolside)': poolsideAvatar,
    '((^|/)trinity-|arcee)': arceeAvatar,
    '((^|/)bge-|(^|/)baai/)': baaiAvatar,
    '(^|/)morph-': morphAvatar,
    '(^|/)aion-': aionlabsAvatar,
    '((^|/)reka-|rekaai)': rekaAvatar,
    '(inkling|thinkingmachines)': thinkingmachinesAvatar,
    // Last resort: the vendor's own prefix, for models outside the families above
    '(^|/)nvidia/': nvidiaAvatar,
    '(^|/)voyage/': voyageAvatar,
    '(^|/)openai/': gptAvatar,
    '(^|/)(meta|meta-llama|facebook)/': llamaAvatar,
    '(^|/)google/': googleAvatar,
    '(^|/)(alibaba|qwen)/': qwenAvatar,
    '(^|/)tencent/': hunyuanAvatar,
    '(^|/)bytedance(-seed)?/': doubaoAvatar,
    '(^|/)baidu/': wenxinAvatar,
    '(^|/)stepfun(-ai)?/': stepfunAvatar,
    '(^|/)mistralai/': mistralAvatar,
    '(^|/)(amazon|aws)[/.]': awsAvatar,
  }

  // Try to match against each pattern
  for (const [pattern, logo] of Object.entries(logoMap)) {
    try {
      const regex = new RegExp(pattern, 'i') // Case-insensitive
      if (regex.test(modelId)) {
        return logo
      }
    } catch (error) {
      logger.warn(`Invalid regex pattern: ${pattern}`, error)
    }
  }

  return undefined
}

/**
 * Get model logo from a Model object
 * Tries to match against model.id first, then falls back to model.name
 */
export function getModelLogo(model: Model | undefined | null): string | undefined {
  if (!model) return undefined

  // Try model.model_id first (e.g., "gpt-4-turbo")
  let logo = getModelLogoById(model.model_id)
  if (logo) return logo

  // Fall back to model.name (e.g., "GPT-4 Turbo")
  logo = getModelLogoById(model.name)
  if (logo) return logo

  return undefined
}

/**
 * Get model logo with fallback character
 * Returns an object indicating whether to use an image or a fallback character
 */
export function getModelAvatarData(model: Model | undefined | null): {
  logo?: string
  fallback: string
} {
  const logo = getModelLogo(model)
  const fallback = model?.name?.charAt(0)?.toUpperCase() || 'M'

  return { logo, fallback }
}
