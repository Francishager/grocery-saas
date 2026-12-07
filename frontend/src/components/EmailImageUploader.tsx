import { useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import { Upload, X, Image as ImageIcon, Loader2 } from 'lucide-react'

interface EmailImageUploaderProps {
  onImageSelect: (imageUrl: string) => void
  campaignId?: string
  templateId?: string
  onClose?: () => void
}

export default function EmailImageUploader({ onImageSelect, campaignId, templateId, onClose }: EmailImageUploaderProps) {
  const { toast } = useToast()
  const [uploading, setUploading] = useState(false)
  const [imageUrl, setImageUrl] = useState('')
  const [altText, setAltText] = useState('')

  const handleFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    // Validate file type
    if (!file.type.startsWith('image/')) {
      toast({
        title: 'Invalid file type',
        description: 'Please select an image file (JPEG, PNG, GIF, WebP).',
        variant: 'destructive'
      })
      return
    }

    // Validate file size (5MB max)
    if (file.size > 5 * 1024 * 1024) {
      toast({
        title: 'File too large',
        description: 'Please select an image smaller than 5MB.',
        variant: 'destructive'
      })
      return
    }

    setUploading(true)

    try {
      const formData = new FormData()
      formData.append('image', file)
      if (campaignId) formData.append('campaignId', campaignId)
      if (templateId) formData.append('templateId', templateId)
      if (altText) formData.append('altText', altText)

      const response = await fetch('/api/email-marketing/images', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: formData
      })

      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || 'Failed to upload image')
      }

      const data = await response.json()
      setImageUrl(data.image.url)
      onImageSelect(data.image.url)

      toast({
        title: 'Image uploaded successfully',
        description: 'Your image has been uploaded and is ready to use.'
      })
    } catch (error: any) {
      console.error('Image upload error:', error)
      toast({
        title: 'Upload failed',
        description: error.message || 'Failed to upload image. Please try again.',
        variant: 'destructive'
      })
    } finally {
      setUploading(false)
    }
  }, [campaignId, templateId, altText, onImageSelect, toast])

  const handleUrlSubmit = () => {
    if (imageUrl) {
      onImageSelect(imageUrl)
      toast({
        title: 'Image added',
        description: 'Image URL has been added to your email.'
      })
    }
  }

  return (
    <Card className="w-full">
      <CardContent className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <ImageIcon className="w-5 h-5" />
            Add Image
          </h3>
          {onClose && (
            <Button variant="ghost" size="sm" onClick={onClose}>
              <X className="w-4 h-4" />
            </Button>
          )}
        </div>

        {/* File Upload */}
        <div className="space-y-2">
          <Label>Upload Image</Label>
          <div className="flex items-center gap-2">
            <Input
              type="file"
              accept="image/jpeg,image/jpg,image/png,image/gif,image/webp"
              onChange={handleFileUpload}
              disabled={uploading}
              className="flex-1"
            />
            {uploading && (
              <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
            )}
          </div>
          <p className="text-xs text-gray-500">
            Supported formats: JPEG, PNG, GIF, WebP. Max size: 5MB
          </p>
        </div>

        {/* URL Input */}
        <div className="space-y-2">
          <Label>Or enter image URL</Label>
          <div className="flex gap-2">
            <Input
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://example.com/image.jpg"
              className="flex-1"
            />
            <Button onClick={handleUrlSubmit} disabled={!imageUrl}>
              Add
            </Button>
          </div>
        </div>

        {/* Alt Text */}
        <div className="space-y-2">
          <Label>Alt Text (for accessibility)</Label>
          <Input
            value={altText}
            onChange={(e) => setAltText(e.target.value)}
            placeholder="Image description"
          />
        </div>

        {/* Preview */}
        {imageUrl && (
          <div className="mt-4">
            <Label>Preview</Label>
            <div className="mt-2 border rounded-lg overflow-hidden">
              <img
                src={imageUrl}
                alt={altText || 'Preview'}
                className="w-full h-auto max-h-64 object-contain"
                onError={() => {
                  toast({
                    title: 'Invalid image URL',
                    description: 'Could not load the image from the provided URL.',
                    variant: 'destructive'
                  })
                }}
              />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
