import { useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import EmailImageUploader from './EmailImageUploader'
import {
  Layout,
  Type,
  Image as ImageIcon,
  Video,
  Link as LinkIcon,
  Palette,
  Eye,
  Save,
  Plus,
  Trash2,
  GripVertical,
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  List,
  Heading1,
  Heading2,
  Code,
  Minus,
  Upload
} from 'lucide-react'

interface EmailSection {
  id: string
  type: 'header' | 'text' | 'image' | 'video' | 'button' | 'divider' | 'spacer'
  content: string
  styles: {
    backgroundColor?: string
    textColor?: string
    fontSize?: string
    padding?: string
    alignment?: 'left' | 'center' | 'right'
    fontWeight?: string
  }
  imageUrl?: string
  altText?: string
  linkUrl?: string
  buttonText?: string
}

interface EmailBuilderProps {
  onSave?: (emailData: any) => void
  initialData?: any
  onCancel?: () => void
}

export default function EmailBuilder({ onSave, initialData, onCancel }: EmailBuilderProps) {
  const { toast } = useToast()
  const [activeTab, setActiveTab] = useState<'content' | 'style' | 'preview'>('content')
  const [subject, setSubject] = useState(initialData?.subject || '')
  const [showImageUploader, setShowImageUploader] = useState(false)
  const [sections, setSections] = useState<EmailSection[]>(initialData?.sections || [
    {
      id: 'header-1',
      type: 'header',
      content: 'Welcome to Our Newsletter',
      styles: {
        backgroundColor: '#1e40af',
        textColor: '#ffffff',
        fontSize: '24px',
        padding: '20px',
        alignment: 'center',
        fontWeight: 'bold'
      }
    },
    {
      id: 'text-1',
      type: 'text',
      content: 'Hello {{name}},\\n\\nThis is a sample email content. You can edit this text to create your custom message.',
      styles: {
        textColor: '#333333',
        fontSize: '16px',
        padding: '20px',
        alignment: 'left'
      }
    }
  ])
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null)
  const [globalStyles, setGlobalStyles] = useState({
    fontFamily: 'Arial, sans-serif',
    maxWidth: '600px',
    backgroundColor: '#ffffff'
  })

  const selectedSection = sections.find(s => s.id === selectedSectionId)

  const addSection = useCallback((type: EmailSection['type']) => {
    const newSection: EmailSection = {
      id: `${type}-${Date.now()}`,
      type,
      content: '',
      styles: {
        textColor: '#333333',
        fontSize: '16px',
        padding: '20px',
        alignment: 'left'
      }
    }

    switch (type) {
      case 'header':
        newSection.content = 'New Header'
        newSection.styles = { ...newSection.styles, backgroundColor: '#1e40af', textColor: '#ffffff', fontSize: '24px', alignment: 'center', fontWeight: 'bold' }
        break
      case 'text':
        newSection.content = 'Add your text content here...'
        break
      case 'image':
        newSection.imageUrl = ''
        newSection.altText = 'Image description'
        break
      case 'video':
        newSection.content = 'https://www.youtube.com/embed/VIDEO_ID'
        break
      case 'button':
        newSection.buttonText = 'Click Here'
        newSection.linkUrl = 'https://yourwebsite.com'
        newSection.styles = { ...newSection.styles, backgroundColor: '#3b82f6', textColor: '#ffffff', padding: '12px 24px', alignment: 'center' }
        break
      case 'divider':
        newSection.styles = { ...newSection.styles, padding: '10px' }
        break
      case 'spacer':
        newSection.styles = { ...newSection.styles, padding: '30px' }
        break
    }

    setSections([...sections, newSection])
    setSelectedSectionId(newSection.id)
  }, [sections])

  const updateSection = useCallback((sectionId: string, updates: Partial<EmailSection>) => {
    setSections(sections.map(s => s.id === sectionId ? { ...s, ...updates } : s))
  }, [sections])

  const deleteSection = useCallback((sectionId: string) => {
    setSections(sections.filter(s => s.id !== sectionId))
    if (selectedSectionId === sectionId) {
      setSelectedSectionId(null)
    }
  }, [sections, selectedSectionId])

  const moveSection = useCallback((fromIndex: number, toIndex: number) => {
    const newSections = [...sections]
    const [moved] = newSections.splice(fromIndex, 1)
    newSections.splice(toIndex, 0, moved)
    setSections(newSections)
  }, [sections])

  const generateHtml = useCallback(() => {
    let html = `
      <div style="font-family: ${globalStyles.fontFamily}; max-width: ${globalStyles.maxWidth}; margin: 0 auto; background-color: ${globalStyles.backgroundColor};">
    `

    sections.forEach(section => {
      const style = `
        background-color: ${section.styles.backgroundColor || 'transparent'};
        color: ${section.styles.textColor || '#333333'};
        font-size: ${section.styles.fontSize || '16px'};
        padding: ${section.styles.padding || '20px'};
        text-align: ${section.styles.alignment || 'left'};
        font-weight: ${section.styles.fontWeight || 'normal'};
      `

      switch (section.type) {
        case 'header':
          html += `<div style="${style}"><h1>${section.content}</h1></div>`
          break
        case 'text':
          html += `<div style="${style}">${section.content.replace(/\n/g, '<br>')}</div>`
          break
        case 'image':
          html += `<div style="${style}"><img src="${section.imageUrl}" alt="${section.altText}" style="max-width: 100%; height: auto;" /></div>`
          break
        case 'video':
          html += `<div style="${style}"><iframe src="${section.content}" style="width: 100%; height: 315px; border: none;" allowfullscreen></iframe></div>`
          break
        case 'button':
          html += `
            <div style="${style}; text-align: center;">
              <a href="${section.linkUrl}" style="background-color: ${section.styles.backgroundColor || '#3b82f6'}; color: ${section.styles.textColor || '#ffffff'}; padding: ${section.styles.padding || '12px 24px'}; text-decoration: none; border-radius: 4px; display: inline-block;">${section.buttonText}</a>
            </div>
          `
          break
        case 'divider':
          html += `<div style="${style}"><hr style="border: none; border-top: 1px solid #e5e7eb;" /></div>`
          break
        case 'spacer':
          html += `<div style="height: ${section.styles.padding || '30px'};"></div>`
          break
      }
    })

    html += '</div>'
    return html
  }, [sections, globalStyles])

  const handleSave = () => {
    const emailData = {
      subject,
      headerHtml: sections.find(s => s.type === 'header')?.content || '',
      bodyHtml: generateHtml(),
      footerHtml: '',
      layoutConfig: { sections },
      styles: globalStyles,
      embeddedImages: sections.filter(s => s.type === 'image').map(s => ({ url: s.imageUrl, alt: s.altText }))
    }

    if (onSave) {
      onSave(emailData)
    } else {
      toast({ title: 'Email saved', description: 'Your email template has been saved.' })
    }
  }

  return (
    <div className="w-full max-w-7xl mx-auto p-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span className="flex items-center gap-2">
              <Layout className="w-5 h-5" />
              Email Builder
            </span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={onCancel}>
                Cancel
              </Button>
              <Button onClick={handleSave}>
                <Save className="w-4 h-4 mr-2" />
                Save
              </Button>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-4">
            <Label htmlFor="subject">Email Subject</Label>
            <Input
              id="subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Enter email subject..."
              className="mt-1"
            />
          </div>

          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="content">Content</TabsTrigger>
              <TabsTrigger value="style">Style</TabsTrigger>
              <TabsTrigger value="preview">Preview</TabsTrigger>
            </TabsList>

            <TabsContent value="content" className="space-y-4">
              <div className="flex flex-wrap gap-2 mb-4">
                <Button size="sm" variant="outline" onClick={() => addSection('header')}>
                  <Heading1 className="w-4 h-4 mr-2" />
                  Header
                </Button>
                <Button size="sm" variant="outline" onClick={() => addSection('text')}>
                  <Type className="w-4 h-4 mr-2" />
                  Text
                </Button>
                <Button size="sm" variant="outline" onClick={() => addSection('image')}>
                  <ImageIcon className="w-4 h-4 mr-2" />
                  Image
                </Button>
                <Button size="sm" variant="outline" onClick={() => addSection('video')}>
                  <Video className="w-4 h-4 mr-2" />
                  Video
                </Button>
                <Button size="sm" variant="outline" onClick={() => addSection('button')}>
                  <LinkIcon className="w-4 h-4 mr-2" />
                  Button
                </Button>
                <Button size="sm" variant="outline" onClick={() => addSection('divider')}>
                  <Minus className="w-4 h-4 mr-2" />
                  Divider
                </Button>
                <Button size="sm" variant="outline" onClick={() => addSection('spacer')}>
                  <Plus className="w-4 h-4 mr-2" />
                  Spacer
                </Button>
              </div>

              <div className="space-y-2">
                {sections.map((section, index) => (
                  <div
                    key={section.id}
                    className={`border rounded-lg p-4 cursor-pointer transition-colors ${
                      selectedSectionId === section.id ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
                    }`}
                    onClick={() => setSelectedSectionId(section.id)}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <GripVertical className="w-4 h-4 text-gray-400 cursor-move" />
                        <span className="text-sm font-medium capitalize">{section.type}</span>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={(e) => {
                          e.stopPropagation()
                          deleteSection(section.id)
                        }}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                    {section.type === 'text' && (
                      <p className="text-sm text-gray-600 truncate">{section.content}</p>
                    )}
                    {section.type === 'header' && (
                      <p className="text-sm font-semibold truncate">{section.content}</p>
                    )}
                    {section.type === 'image' && (
                      <p className="text-sm text-gray-600">Image: {section.imageUrl || 'Not set'}</p>
                    )}
                    {section.type === 'button' && (
                      <p className="text-sm text-gray-600">Button: {section.buttonText}</p>
                    )}
                  </div>
                ))}
              </div>

              {selectedSection && (
                <Card className="mt-4">
                  <CardHeader>
                    <CardTitle className="text-lg">Edit {selectedSection.type}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {(selectedSection.type === 'text' || selectedSection.type === 'header') && (
                      <div>
                        <Label>Content</Label>
                        <Textarea
                          value={selectedSection.content}
                          onChange={(e) => updateSection(selectedSection.id, { content: e.target.value })}
                          rows={4}
                          className="mt-1"
                        />
                      </div>
                    )}

                    {selectedSection.type === 'image' && (
                      <>
                        <div>
                          <Label>Image URL</Label>
                          <div className="flex gap-2 mt-1">
                            <Input
                              value={selectedSection.imageUrl || ''}
                              onChange={(e) => updateSection(selectedSection.id, { imageUrl: e.target.value })}
                              placeholder="https://example.com/image.jpg"
                              className="flex-1"
                            />
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setShowImageUploader(true)}
                            >
                              <Upload className="w-4 h-4 mr-2" />
                              Upload
                            </Button>
                          </div>
                        </div>
                        <div>
                          <Label>Alt Text</Label>
                          <Input
                            value={selectedSection.altText || ''}
                            onChange={(e) => updateSection(selectedSection.id, { altText: e.target.value })}
                            placeholder="Image description"
                            className="mt-1"
                          />
                        </div>
                      </>
                    )}

                    {selectedSection.type === 'video' && (
                      <div>
                        <Label>Video URL (YouTube Embed)</Label>
                        <Input
                          value={selectedSection.content}
                          onChange={(e) => updateSection(selectedSection.id, { content: e.target.value })}
                          placeholder="https://www.youtube.com/embed/VIDEO_ID"
                          className="mt-1"
                        />
                      </div>
                    )}

                    {selectedSection.type === 'button' && (
                      <>
                        <div>
                          <Label>Button Text</Label>
                          <Input
                            value={selectedSection.buttonText || ''}
                            onChange={(e) => updateSection(selectedSection.id, { buttonText: e.target.value })}
                            placeholder="Click Here"
                            className="mt-1"
                          />
                        </div>
                        <div>
                          <Label>Link URL</Label>
                          <Input
                            value={selectedSection.linkUrl || ''}
                            onChange={(e) => updateSection(selectedSection.id, { linkUrl: e.target.value })}
                            placeholder="https://yourwebsite.com"
                            className="mt-1"
                          />
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            <TabsContent value="style" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Global Styles</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label>Font Family</Label>
                    <select
                      value={globalStyles.fontFamily}
                      onChange={(e) => setGlobalStyles({ ...globalStyles, fontFamily: e.target.value })}
                      className="w-full mt-1 p-2 border rounded"
                    >
                      <option value="Arial, sans-serif">Arial</option>
                      <option value="Georgia, serif">Georgia</option>
                      <option value="'Times New Roman', serif">Times New Roman</option>
                      <option value="'Courier New', monospace">Courier New</option>
                      <option value="Verdana, sans-serif">Verdana</option>
                    </select>
                  </div>
                  <div>
                    <Label>Max Width</Label>
                    <Input
                      value={globalStyles.maxWidth}
                      onChange={(e) => setGlobalStyles({ ...globalStyles, maxWidth: e.target.value })}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label>Background Color</Label>
                    <Input
                      type="color"
                      value={globalStyles.backgroundColor}
                      onChange={(e) => setGlobalStyles({ ...globalStyles, backgroundColor: e.target.value })}
                      className="mt-1"
                    />
                  </div>
                </CardContent>
              </Card>

              {selectedSection && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Section Styles</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div>
                      <Label>Text Color</Label>
                      <Input
                        type="color"
                        value={selectedSection.styles.textColor || '#333333'}
                        onChange={(e) => updateSection(selectedSection.id, {
                          styles: { ...selectedSection.styles, textColor: e.target.value }
                        })}
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <Label>Background Color</Label>
                      <Input
                        type="color"
                        value={selectedSection.styles.backgroundColor || '#ffffff'}
                        onChange={(e) => updateSection(selectedSection.id, {
                          styles: { ...selectedSection.styles, backgroundColor: e.target.value }
                        })}
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <Label>Font Size</Label>
                      <Input
                        value={selectedSection.styles.fontSize || '16px'}
                        onChange={(e) => updateSection(selectedSection.id, {
                          styles: { ...selectedSection.styles, fontSize: e.target.value }
                        })}
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <Label>Padding</Label>
                      <Input
                        value={selectedSection.styles.padding || '20px'}
                        onChange={(e) => updateSection(selectedSection.id, {
                          styles: { ...selectedSection.styles, padding: e.target.value }
                        })}
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <Label>Alignment</Label>
                      <select
                        value={selectedSection.styles.alignment || 'left'}
                        onChange={(e) => updateSection(selectedSection.id, {
                          styles: { ...selectedSection.styles, alignment: e.target.value as any }
                        })}
                        className="w-full mt-1 p-2 border rounded"
                      >
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                      </select>
                    </div>
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            <TabsContent value="preview">
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Eye className="w-5 h-5" />
                    Email Preview
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div
                    className="border rounded-lg p-4 overflow-auto"
                    style={{ maxHeight: '600px' }}
                    dangerouslySetInnerHTML={{ __html: generateHtml() }}
                  />
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      {showImageUploader && selectedSection && selectedSection.type === 'image' && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-lg w-full mx-4">
            <EmailImageUploader
              onImageSelect={(url) => {
                updateSection(selectedSection.id, { imageUrl: url })
                setShowImageUploader(false)
              }}
              onClose={() => setShowImageUploader(false)}
            />
          </div>
        </div>
      )}
    </div>
  )
}
